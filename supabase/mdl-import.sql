-- Additive: after letter-requests-mdl.sql. No records or series are seeded.
-- Only letter-request admins may preview/import; existing rows are never changed.
begin;
do $$ begin
 if to_regclass('public.dcc_mdl_unique_annual_sequence') is null
 or to_regprocedure('public.dcc_letter_require_admin()') is null then
  raise exception 'Install and verify the MDL integration first.';
 end if;
end $$;

-- A series configured AFTER an import must not restart below the imported year.
create or replace function public.dcc_mdl_import_series_floor()
returns trigger language plpgsql security definer set search_path='' as $$
declare highest numeric;
begin
 perform pg_catalog.pg_advisory_xact_lock(185493,12431);
 if new.prefix in ('SLK-KTG1-GEN-ST-LTR-','TEST-SLK-KTG1-GEN-ST-LTR-') then
  select max((parts.m)[2]::numeric) into highest
  from public.dcc_records d
  cross join lateral pg_catalog.regexp_match(upper(btrim(d.payload->>'docNo')),
   '^'||new.prefix||'[A-Z0-9]{1,12}-([0-9]{4})-[IVX]{1,4}-([0-9]{1,19})$') parts(m)
  where d.kind='doc' and (parts.m)[1]::integer=new.series_year;
  if highest>=9223372036854775807::numeric then raise exception 'Existing annual sequence exceeds supported range'; end if;
  if highest is not null then new.next_sequence:=greatest(new.next_sequence,(highest+1)::bigint); end if;
 end if;
 return new;
end $$;
revoke all on function public.dcc_mdl_import_series_floor() from public,anon,authenticated,service_role;
drop trigger if exists dcc_mdl_import_series_floor on public.dcc_letter_number_series;
create trigger dcc_mdl_import_series_floor before insert on public.dcc_letter_number_series
 for each row execute function public.dcc_mdl_import_series_floor();

create or replace function public.dcc_mdl_import_documents(p_rows jsonb,p_commit boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=public.dcc_letter_require_admin();
 item jsonb; payload jsonb; key text; value text; doc_number text; norm text; parts text[];
 yr integer; seq_value bigint; identity_key text; import_prefix text; valid_prefix text;
 i integer:=0; disposition text; reason text; record_id text;
 result jsonb:='[]'::jsonb; seen_numbers text[]:='{}'; seen_sequences text[]:='{}';
begin
 if p_commit is null or jsonb_typeof(p_rows) is distinct from 'array' then
  raise exception 'Invalid import batch' using errcode='22023'; end if;
 if jsonb_array_length(p_rows) not between 1 and 500 or octet_length(p_rows::text)>4000000 then
  raise exception 'Import 1–500 rows with a total payload under 4 MB' using errcode='22023'; end if;
 -- Same transaction lock used by manual register writes and letter allocation.
 perform pg_catalog.pg_advisory_xact_lock(185493,12431);
 select case when count(distinct s.prefix)=1 then min(s.prefix) end into valid_prefix
 from public.dcc_letter_number_series s;
 for item in select a.value from jsonb_array_elements(p_rows) a loop
  i:=i+1; payload:='{}'::jsonb; reason:=null; identity_key:=null; yr:=null; seq_value:=null; import_prefix:=null;
  if jsonb_typeof(item) is distinct from 'object' then reason:='Invalid row.';
  else
   foreach key in array array['docNo','title','registered','category','direction','revision','status','owner','department','approver','due','completed','remarks'] loop
    if item ? key and jsonb_typeof(item->key) is distinct from 'string' then reason:='Fields must contain text.'; exit; end if;
    value:=btrim(coalesce(item->>key,''));
    if length(value)>(case key when 'docNo' then 240 when 'title' then 500 else 4000 end) then reason:='Text exceeds import limit.'; exit; end if;
    payload:=payload||jsonb_build_object(key,value);
   end loop;
  end if;
  doc_number:=payload->>'docNo'; norm:=lower(doc_number);
  if reason is null then
   if coalesce(doc_number,'')='' or coalesce(payload->>'title','')='' or coalesce(payload->>'registered','')='' then
    reason:='Document number, title and registration date are required.';
   elsif payload->>'category' not in ('SOP / Procedure','Policy / Manual','Drawing','Technical Document','Report','Letter / Correspondence','Form / Template','Contract / Agreement','Other')
    or payload->>'direction' not in ('Internal','Incoming','Outgoing','Unspecified')
    or payload->>'status' not in ('Draft','Under Review','Pending Approval','Approved','Distributed','Returned','Archived','Superseded') then
    reason:='Invalid category, direction or status.';
   end if;
  end if;
  if reason is null then
   foreach key in array array['registered','due','completed'] loop
    value:=payload->>key; if value='' and key<>'registered' then continue; end if;
    begin
     if value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or to_char(value::date,'YYYY-MM-DD')<>value then reason:='Invalid date: '||key; exit; end if;
    exception when datetime_field_overflow or invalid_datetime_format then reason:='Invalid date: '||key; exit;
    end;
   end loop;
  end if;
  if reason is null and upper(doc_number) ~ '^(TEST-)?SLK-KTG1-GEN-ST-LTR-' then
   parts:=pg_catalog.regexp_match(upper(doc_number),
    '^(TEST-)?SLK-KTG1-GEN-ST-LTR-[A-Z0-9]{1,12}-([0-9]{4})-(I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)-([0-9]{1,19})$');
   if parts is null then reason:='Invalid DCC letter format.';
   elsif (parts[2]::integer not between 2000 and 2199) or (parts[4]::numeric not between 1 and 999999999999) then reason:='Invalid annual year or sequence.';
   else
    import_prefix:=coalesce(parts[1],'')||'SLK-KTG1-GEN-ST-LTR-';
    if valid_prefix is distinct from import_prefix then reason:='Number does not match the configured official/test series.';
    else yr:=parts[2]::integer;seq_value:=parts[4]::bigint;identity_key:=yr::text||':'||seq_value::text;
    end if;
   end if;
  end if;
  if reason is not null then disposition:='invalid';
  elsif norm=any(seen_numbers) or (identity_key is not null and identity_key=any(seen_sequences)) then
   disposition:='duplicate';reason:='Duplicate document number or annual sequence in this file.';
  elsif exists(select 1 from public.dcc_records d where d.kind='doc' and
      (lower(btrim(d.payload->>'docNo'))=norm or
      (identity_key is not null and public.dcc_letter_mdl_sequence_key(d.payload->>'docNo')=identity_key))) then
   disposition:='duplicate';reason:='Already registered; existing document is unchanged.';
  elsif identity_key is not null and exists(select 1 from public.dcc_letter_numbers n where n.series_year=yr and n.sequence_no=seq_value) then
   disposition:='duplicate';reason:='Number belongs to request ledger; manage it in Requests.';
  else
   seen_numbers:=array_append(seen_numbers,norm);
   if identity_key is not null then seen_sequences:=array_append(seen_sequences,identity_key); end if;
   if p_commit then
    record_id:='dcc-'||gen_random_uuid()::text;
    insert into public.dcc_records(id,kind,payload,created_by,updated_by)
    values(record_id,'doc',payload||jsonb_build_object('id',record_id,'importSource','Excel/CSV'),actor,actor);
    if identity_key is not null then
     update public.dcc_letter_number_series s set next_sequence=greatest(s.next_sequence,seq_value+1)
      where s.series_year=yr and s.prefix=import_prefix;
    end if;
    disposition:='imported';reason:='Imported into Document Register.';
   else disposition:='ready';reason:='Ready to import.';
   end if;
  end if;
  result:=result||jsonb_build_array(jsonb_build_object('index',i-1,'status',disposition,'message',reason));
 end loop;
 return result;
end $$;
revoke all on function public.dcc_mdl_import_documents(jsonb,boolean) from public,anon,authenticated,service_role;
grant execute on function public.dcc_mdl_import_documents(jsonb,boolean) to authenticated;
commit;
