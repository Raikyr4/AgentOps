# Serviço de pedidos (V1)

Serviço fictício, só para mostrar o formato que `preparar_servico.py` lê: o nome do tipo, uma linha de descrição e a tabela
`Propriedades | Tipo | Descrição`. `Obrigatório`, `Valores permitidos:` e `Formato: (...)` são reconhecidos.

WSDL PRD: https://api.exemplo.com/v1/ServicoDePedidos?wsdl
WSDL HML: https://hml.exemplo.com/v1/ServicoDePedidos?wsdl

Pedido
Dados do pedido.
| Propriedades | Tipo | Descrição |
| --- | --- | --- |
| Numero <br> Obrigatório | Int | Número do pedido. |
| Situacao <br> Obrigatório | Nullable<Int> | Situação do pedido. <br> Valores permitidos: SituacaoDoPedido |
| DataDoPedido <br> Obrigatório | DateTime | Data do pedido. <br> Formato: (yyyy-MM-dd) |
| DataDeEntrega | Nullable<DateTime> | Data de entrega, quando já marcada. <br> Formato: (yyyy-MM-dd) |
| Cliente <br> Obrigatório | Cliente | Quem comprou. |
| Itens <br> Obrigatório | Lista<ItemDoPedido> | Itens do pedido. |
| PossuiDesconto | Nullable<Boolean> | Indica se há desconto. <br> Formato: (0 = Falso, 1 = Verdadeiro) |
| ValorDoDesconto | Nullable<Decimal> | Obrigatório quando PossuiDesconto = 1. |
| Observacao | String | Texto livre. |

Cliente
Dados de quem comprou.
| Propriedades | Tipo | Descrição |
| --- | --- | --- |
| Nome <br> Obrigatório | String | Nome completo. |
| CpfCnpj <br> Obrigatório | String | CPF ou CNPJ, só dígitos. |
| Email | String | E-mail de contato. |

ItemDoPedido
Um produto do pedido.
| Propriedades | Tipo | Descrição |
| --- | --- | --- |
| CodigoDoProduto <br> Obrigatório | Int | Código do produto. |
| Quantidade <br> Obrigatório | Decimal | Quantidade. |
| ValorUnitario <br> Obrigatório | Decimal | Valor de uma unidade. |
