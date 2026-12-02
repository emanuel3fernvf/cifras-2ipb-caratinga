# Projeto técnico — modo de apresentação no índice

## Direção

Implementação compartilhada em `assets/`, carregada nos índices via
`assets/index.js` (após a variante / Pad), para cobrir todos os eventos sem
duplicar lógica por pasta.

Componentes:

- `assets/presentation-mode.js` — estado, UI do índice, modal, navegação e
  pesquisa no catálogo.
- `assets/presentation-mode.css` — aparência do modo ativo, modal e painel de
  pesquisa.

## Fluxo

```text
Índice carrega
  -> ler preferências (modo on/off, slide|rolagem, fundo, tamanho)
  -> se modo on: aplicar tema do índice, ocultar .capo-btn, mostrar controles do índice
  -> clique em link de música
       | modo off -> navegação normal
       | modo on  -> preventDefault
            -> fetch HTML da cifra
            -> parse estrofes / filtrar linhas (RF-05) / incluir título
            -> se vazio: modal com mensagem
            -> senão: abrir modal, requestFullscreen (best effort)
            -> render slide ou rolagem
```

O botão **Pesquisar** dos controles do índice abre uma apresentação vazia com
o painel de pesquisa aberto. No modal, inicialmente só o menu fica visível;
abri-lo revela o painel e, à esquerda, **Tela vazia** e os controles de fonte.
Selecionar um resultado busca a cifra e substitui o conteúdo sem fechar o modal.
**Tela vazia** remove o texto projetado sem fechar a apresentação.

O catálogo é carregado de `catalogo.json`. A busca por conteúdo lê os `<pre>`
das cifras com concorrência limitada e mantém os textos em memória durante a
sessão. Resultados e filtros são atualizados sem navegar para os arquivos.
O checkbox de limpeza fica numa linha separada e inicia marcado. Ao selecionar
uma música, a revisão recebe apenas o texto dessa cifra; as correções são
persistidas por caminho da música e só são aplicadas a ela. Confirmar abre a
letra no modal existente; cancelar preserva a apresentação e a busca atuais.

## Parse da letra

1. `fetch` do `href` da música (mesma pasta do índice).
2. Extrair `body > pre` (ou equivalente) e, se útil, `.holyrics-title`.
3. Reutilizar a noção de estrofe já usada nas cifras (blocos separados por
   linha em branco / `.strophe` se o HTML já processado não estiver disponível
   no fetch estático — no HTML fonte o `<pre>` ainda é texto bruto).
4. No HTML bruto: dividir por linhas em branco; classificar linhas como acorde,
   marcador `[...]` ou verso (critérios alinhados ao processador de cifras /
   exportação Holyrics).
5. Título: garantir um bloco apresentável com o título da música (rótulo do
   link ou `.holyrics-title` / primeira linha de título do pre), tratado como
   estrofe normal na sequência.

## Navegação numérica

- Buffer de no máximo 2 dígitos enquanto a apresentação está aberta.
- `Enter` confirma; limpa o buffer.
- Índice interno 0-based; exibição/entrada 1-based.
- `N > total` → último slide/estrofe.
- Teclas fora de dígitos/Enter/setas/Esc não acumulam no buffer de forma
  ambígua (Esc limpa e/ou fecha conforme RF-04).

## Fullscreen e fundo

- `document.documentElement.requestFullscreen()` como melhor esforço.
- Falha: manter `position: fixed; inset: 0; z-index` alto.
- Tecla Esc fecha o modal e permite a saída do fullscreen nativo. O botão
  visual **ESC** oculta apenas o modal, mantendo o documento em fullscreen.
- Fundo: `localStorage` (ou IndexedDB se necessário) com data URL / blob key;
  ao falhar quota → preto sólido e, se possível, avisar discretamente.

## Pesquisa

- Normalizar consulta, título e conteúdo com lowercase e remoção de diacríticos.
- **Por título** inicia marcado; **Por conteúdo**, desmarcado. A interface
  impede que ambos fiquem desmarcados.
- A busca de conteúdo carrega todas as cifras do catálogo com até oito
  requisições simultâneas; arquivos indisponíveis são contabilizados e
  reportados no painel.
- Ao selecionar um resultado, o painel fecha e a cifra renderiza no mesmo
  modal. Se o carregamento falhar, a letra atual permanece e o painel informa
  o erro.

## Texto

- Contorno: combinação de `-webkit-text-stroke` e/ou `text-shadow` em múltiplas
  direções para borda por glifo.
- +/− ajusta tamanho base; após cada mudança de slide/tamanho, medir overflow
  e reduzir fonte até caber (modo slide) ou até a estrofe alvo caber na
  viewport útil (modo rolagem, se aplicável ao bloco focado).

## Interceptação de links

Seletores amplos em `#content`: `a[href$=".html"]` que apontam para cifras do
evento, excluindo Capo (já oculto) e âncoras não-música. Capo:
`display: none` via classe no `body` quando modo ativo
(ex.: `body.presentation-mode-on .capo-btn { display: none }`).

## Persistência (chaves sugeridas)

| Chave                                      | Valor        |
|--------------------------------------------|--------------|
| `catalog-presentation-mode`                | `1` / `0`    |
| `catalog-presentation-view`                | `slide` / `scroll` |
| `catalog-presentation-bg`                  | data URL ou vazio |
| `catalog-presentation-font` (opcional)     | percent      |

## Riscos

- HTML de cifra bruto vs. já processado: o fetch retorna fonte com `<pre>`
  texto; o parse deve ser no texto, não depender de `.strophe` no DOM remoto.
- Ordem Pad vs. novo botão: garantir inserção estável à direita do Holyrics.
- iOS: fullscreen limitado; fallback viewport é requisito aceito.
