# Compraê 🛒

O **Compraê** é um aplicativo web (PWA) de lista de compras que criei para resolver uma necessidade real do dia a dia: organizar as compras da casa de um jeito simples, sem anúncios, e permitir que mais de uma pessoa da mesma residência acompanhe e atualize a lista.

## 💡 Como este projeto foi feito

Estou no início da minha graduação em ADS, ainda focada em **levantamento de requisitos e regras de negócio**. Por isso, o código deste aplicativo foi construído com o apoio de **Inteligência Artificial (vibe coding)**, enquanto eu atuei na parte de produto, análise e validação:

- Levantando as necessidades reais de uso no dia a dia.
- Definindo o comportamento esperado de cada tela e regra de negócio.
- Testando o aplicativo no uso real para encontrar inconsistências e casos de erro.
- Solicitando ajustes, simplificações e revisões de segurança antes de publicar.

Meu objetivo é usar o Compraê como um projeto vivo: conforme avanço nas disciplinas do curso, volto aqui para entender melhor o código por trás de cada parte, refatorar e documentar meu aprendizado.

## O que o aplicativo faz

- **Lista de compras:** produtos com categoria, quantidade, preço opcional e observação. Os itens comprados vão automaticamente para o final da lista.
- **Busca única:** digite o nome do produto na barra da lista e toque em "Adicionar". Se o produto ainda não existir, o cadastro abre com o nome preenchido.
- **Arquivar produtos:** produtos que aparecem só em algumas épocas (como panetone) podem ser arquivados e reativados depois, sem perder o histórico.
- **Estoque:** mostra o que está em casa, permite ajustes manuais e registra as compras finalizadas.
- **Histórico de preços:** guarda os preços pagos em cada compra.
- **Comparador de preços:** compara produtos em cinco modos: comprimento, peso, volume, unidade e concentrados. Mostra qual opção é mais econômica e avisa quando há empate.
- **Configurações:** você escolhe quais campos opcionais aparecem (marca, observações, preço, subcategoria, estabelecimento e motivo do ajuste de estoque). Ocultar um campo não apaga os dados já salvos.
- **Backup:** você pode baixar todos os dados em um arquivo `.json` e restaurar esse arquivo depois.
- **Residência compartilhada (opcional):** com uma conta Google e o Firebase configurado, as pessoas da mesma casa veem e alteram as mesmas listas e o mesmo estoque.

## 🔗 Como acessar

- **Pelo navegador:** [Acessar o Compraê](https://the-anju.github.io/comprae/)
- **No celular:** abra o link no Chrome ou Safari e toque em **Instalar aplicativo** ou **Adicionar à tela inicial**.

## 🛠️ Tecnologias presentes no projeto

_(Ferramentas que fazem o app rodar hoje e que estou estudando aos poucos)_

- HTML, CSS e JavaScript
- PWA (funcionamento offline e instalação no celular)
- `localStorage` e **Firebase** (autenticação com Google e sincronização em tempo real)
- **GitHub Pages** (hospedagem)

## Licença

Projeto de estudo, sem licença definida.

## Feito por **AnJu** ☕
