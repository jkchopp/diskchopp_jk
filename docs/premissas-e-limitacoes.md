# Premissas e limitações conhecidas

## Premissas adotadas

- **Moeda e fuso:** BRL e `America/Sao_Paulo` para todas as datas de negócio (vencimentos, agenda, corte de contagem, relatórios).
- **Uma empresa por instalação**, ou seja, sem multiempresa. Os dados da empresa ficam em `company_settings` (linha única).
- **Litragens comerciais** por variante de produto (por exemplo 20/30/50 L). O preço por litro é a referência; o valor do barril é derivado e arredondado ao centavo.
- **Margem mínima global** de 20%, configurável. Não há margem por produto ou cliente.
- **Política de crédito** com valores fictícios de referência, que precisam ser substituídos pelas taxas reais da operadora antes da produção.
- **Boleto, Pix e cartão** são **registros** internos (cobrança, recebimento, recebível da operadora). Não há integração bancária, adquirente, nem emissão fiscal (NF-e/NFS-e).
- **Geocodificação:** com `GEOCODER_PROVIDER=none`, as coordenadas vêm do cadastro ou são informadas manualmente em *Corrigir endereço*. Paradas sem coordenadas não entram no cálculo da rota.
- **Convites no modo local:** o link de convite ou redefinição aparece na tela para o administrador repassar. No modo Supabase, ele é enviado por e-mail.

## Limitações conhecidas

| Tema | Situação | Mitigação / próximo passo |
|---|---|---|
| Custos no banco | A RLS restringe **linhas**, não colunas. Custo e valor patrimonial são removidos pelos serviços para quem não tem `orders.view_costs` | Ninguém além do servidor acessa o banco (schema não exposto ao PostgREST). Se no futuro houver acesso direto, mover custos para tabela/visão separada |
| CSP de estilos | `style-src` permite `'unsafe-inline'` (estilos inline do React/Tailwind) | `script-src` usa nonce + `strict-dynamic`, que é o vetor relevante |
| Busca de clientes no pedido | O seletor mostra até 30 resultados por busca | Refinar a busca pelo nome/documento |
| Recuperação de MFA (Supabase) | Sem códigos de recuperação próprios: o administrador reseta os fatores do usuário em *Configurações → Usuários* (com motivo, auditado) | Avaliar códigos de recuperação |
| PDF para logística | O PDF do pedido omite valores recebidos para perfis sem `orders.view` nem `finance.view` (ex.: logística) | Intencional |
| Rotas | Heurística (vizinho mais próximo + 2-opt) com distância haversine × 1,3; sem trânsito real | Integrar provedor de rotas se necessário |
| Visão do motorista | Requer conexão (sem modo offline) | PWA/offline em fase futura |
| Rate limit | Por e-mail e por IP, persistido no banco (5 falhas / 15 min). Não substitui proteção de borda | Ativar Vercel Firewall/BotID em produção |
| Anexos | Upload validado apenas para o logo da empresa (PNG ou JPEG, ≤ 300 KB, assinatura do arquivo verificada no servidor) | Outros anexos fora do escopo atual |

## Decisão do responsável: verificação em duas etapas desligada

Por decisão da JK CHOPP (09/12/2026), o preview roda com `REQUIRE_MFA_PRIVILEGED=false`:
administradores e gerentes entram só com e-mail e senha. Para religar, basta voltar a variável
para `true` na Vercel e publicar de novo. Cada usuário privilegiado configura o app autenticador
no próximo acesso. Para produção, a recomendação continua sendo `true`.
