-- Apply after zoom-requests.sql and the Zoom admin migrations.
-- New requests omit contact numbers; legacy payload/history stays intact.
begin;
create or replace function public.dcc_zoom_validate(p jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare k text; v text; result jsonb:='{}'::jsonb; d date; s time; e time;
begin
 if jsonb_typeof(p) is distinct from 'object' then raise exception 'Invalid meeting data' using errcode='22023'; end if;
 for k in select unnest(array['name','department','title','date','start','end','participants','translator','recording','notes']) loop
   if jsonb_typeof(p->k) is distinct from 'string' then raise exception 'Invalid meeting field: %',k using errcode='22023'; end if;
   v:=btrim(p->>k);
   if char_length(v)>(case k when 'name' then 100 when 'department' then 80 when 'title' then 200 when 'participants' then 400 when 'notes' then 400 else 30 end)
     or (k<>'notes' and v='') then raise exception 'Invalid meeting field: %',k using errcode='22023'; end if;
   result:=result||jsonb_build_object(k,v);
 end loop;
 if (result->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   or (result->>'start') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
   or (result->>'end') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
   or (result->>'translator') not in ('Yes','No') or (result->>'recording') not in ('Yes','No') then
   raise exception 'Invalid meeting information' using errcode='22023';
 end if;
 d:=(result->>'date')::date;s:=(result->>'start')::time;e:=(result->>'end')::time;
 if d not between (statement_timestamp() at time zone 'Asia/Jakarta')::date and date '2199-12-31' or e<=s then
   raise exception 'Invalid meeting schedule' using errcode='22023';
 end if;
 return result;
end $$;
commit;
