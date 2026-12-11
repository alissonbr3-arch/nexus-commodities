-- Portal do cliente: o cliente deixa de ler as tabelas nexus_negocios, nexus_cadastros e nexus_fazendas
-- direto (onde a policy liberava a linha inteira: comissão, boleto, nota de comissão, dados bancários e
-- cláusulas do comprador etc.) e passa a ler só as views abaixo, com as colunas que o portal mostra.
-- As views rodam com o dono (passam por cima do RLS) e filtram pelo login: o próprio cadastro/grupo
-- (nexus_meus_cadastro_ids) e as contrapartes dos negócios dele. A equipe (is_nexus_staff) vê tudo,
-- pra visualização "?ver=" do portal. As policies da equipe nas tabelas não mudam.

create or replace view public.nexus_portal_negocios as
select n.id, n.data, n.numero_contrato, n.grao, n.safra, n.contraparte, n.quantidade, n.unidade, n.preco,
       n.status, n.cliente_id, n.produtor_id, n.fazenda_id, n.armazem_id, n.modalidade, n.local_origem,
       n.data_inicio_embarque, n.data_fim_embarque, n.data_pagamento, n.funrural_forma,
       n.embarque_finalizado, n.check_liberacao_embarque, n.check_pagamento, n.liberacao_sacas,
       n.deleted_at, n.created_at
from public.nexus_negocios n
where n.deleted_at is null
  and (n.produtor_id = any (public.nexus_meus_cadastro_ids(auth.uid()))
       or n.cliente_id = any (public.nexus_meus_cadastro_ids(auth.uid()))
       or public.is_nexus_staff(auth.uid()));

-- Do próprio cadastro (e do grupo) vem o perfil; das contrapartes, só o que vai na confirmação.
create or replace view public.nexus_portal_cadastros as
with meus as (select public.nexus_meus_cadastro_ids(auth.uid()) as ids, public.is_nexus_staff(auth.uid()) as staff)
select c.id, c.nome, c.tipo, c.cidade, c.uf, c.cpf, c.cnpj, c.inscricao_estadual, c.propriedade,
       case when proprio then c.grupo_id end as grupo_id,
       case when proprio then c.user_id end as user_id,
       case when proprio then c.email end as email,
       case when proprio then c.telefone end as telefone,
       case when proprio then c.endereco end as endereco,
       case when proprio then c.volume_anual_soja end as volume_anual_soja,
       case when proprio then c.volume_anual_milho end as volume_anual_milho
from public.nexus_cadastros c
cross join meus m
cross join lateral (select (m.staff or c.id = any (m.ids)) as proprio) p
where m.staff
   or c.id = any (m.ids)
   or exists (select 1 from public.nexus_negocios n
              where n.deleted_at is null
                and ((n.cliente_id = any (m.ids) and n.produtor_id = c.id)
                  or (n.produtor_id = any (m.ids) and n.cliente_id = c.id)));

create or replace view public.nexus_portal_fazendas as
select f.id, f.produtor_id, f.nome, f.municipio_uf, f.inscricao_estadual
from public.nexus_fazendas f
where public.is_nexus_staff(auth.uid())
   or f.produtor_id = any (public.nexus_meus_cadastro_ids(auth.uid()))
   or exists (select 1 from public.nexus_negocios n
              where n.fazenda_id = f.id and n.deleted_at is null
                and (n.produtor_id = any (public.nexus_meus_cadastro_ids(auth.uid()))
                  or n.cliente_id = any (public.nexus_meus_cadastro_ids(auth.uid()))));

revoke all on public.nexus_portal_negocios, public.nexus_portal_cadastros, public.nexus_portal_fazendas from public, anon;
grant select on public.nexus_portal_negocios, public.nexus_portal_cadastros, public.nexus_portal_fazendas to authenticated;

-- Fecha a leitura direta das tabelas pelo cliente (a equipe continua com as policies *_staff).
drop policy if exists nexus_negocios_cliente_select on public.nexus_negocios;
drop policy if exists nexus_cadastros_cliente_select on public.nexus_cadastros;
drop policy if exists nexus_fazendas_cliente_select on public.nexus_fazendas;
