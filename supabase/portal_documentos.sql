-- Pasta "Documentos" do portal do cliente (portal/index.html).
-- O produtor logado pode LER (só ler) os anexos dos negócios em que ele (ou o grupo dele) é o VENDEDOR,
-- e só dos tipos liberados: confirmação, contrato, comprovante de pagamento e liberação de embarque.
-- Todo o resto do bucket nexus-anexos (nota de comissão "nota-fiscal_*", NFP, contra nota, confissão de
-- dívida, arquivos sem nome padrão etc.) continua só pra equipe. Não dá escrita nem exclusão a ninguém.

-- Tipo do documento pelo nome do arquivo (o mesmo padrão de nome que o painel/IA usam ao salvar).
-- Caminho esperado: <negocio_id>/<timestamp>_<nome>. Qualquer outro formato = null (não liberado).
create or replace function public.nexus_portal_doc_tipo(caminho text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when array_length(string_to_array(caminho, '/'), 1) <> 2 then null
    when nome like 'nota-fiscal%' then null
    when nome like 'confirmacao%' then 'confirmacao'
    when nome like 'contrato%' then 'contrato'
    when nome like 'liberacao%' then 'liberacao_embarque'
    when nome ~ '^(\d+|\{seq\}) - pgto ' then 'pagamento'
    when nome like 'comprovante de pagamento%' or nome like 'comprovante pgto%' then 'pagamento'
    else null
  end
  from (
    select translate(lower(regexp_replace(split_part(caminho, '/', 2), '^\d+_', '')),
                     'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc') as nome
  ) s;
$$;

-- O usuário logado pode ver este anexo? (vendedor do negócio, negócio não excluído, tipo liberado)
create or replace function public.nexus_portal_pode_ver_anexo(caminho text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.nexus_portal_doc_tipo(caminho) is not null
     and exists (
       select 1 from public.nexus_negocios n
       where n.id::text = split_part(caminho, '/', 1)
         and n.deleted_at is null
         and n.produtor_id = any (public.nexus_meus_cadastro_ids(auth.uid()))
     );
$$;

revoke all on function public.nexus_portal_pode_ver_anexo(text) from public, anon;
grant execute on function public.nexus_portal_pode_ver_anexo(text) to authenticated;

drop policy if exists nexus_anexos_produtor_select on storage.objects;
create policy nexus_anexos_produtor_select on storage.objects
  for select to authenticated
  using (bucket_id = 'nexus-anexos' and public.nexus_portal_pode_ver_anexo(name));

-- Nome do armazém do negócio, pra Liberação de Embarque gerada no portal. O cliente não lê o cadastro
-- do armazém (nexus_cadastros), então devolve só o nome, e só pro vendedor/comprador desse negócio.
create or replace function public.nexus_portal_armazem_nome(p_negocio_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select a.nome
  from public.nexus_negocios n
  join public.nexus_cadastros a on a.id = n.armazem_id
  where n.id = p_negocio_id
    and n.deleted_at is null
    and (n.produtor_id = any (public.nexus_meus_cadastro_ids(auth.uid()))
         or n.cliente_id = any (public.nexus_meus_cadastro_ids(auth.uid()))
         or public.is_nexus_staff(auth.uid()));
$$;

revoke all on function public.nexus_portal_armazem_nome(uuid) from public, anon;
grant execute on function public.nexus_portal_armazem_nome(uuid) to authenticated;
