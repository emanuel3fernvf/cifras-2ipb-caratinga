# Projeto técnico — apresentação remota WebRTC

## Direção

Implementação compartilhada em `assets/remote-control.js` e
`assets/remote-control.css`, carregada após `assets/presentation-mode.js`.

Decisão Q14: permitir sinalização online e TURN. A sinalização inicial usa
PeerJS Cloud. Conexão direta usa STUN público e TURN configurável pelo usuário.
O fluxo permanece compatível com publicação estática no GitHub Pages.

## Arquitetura

- Dois papéis na mesma página de índice: `Monitor` e `Controlador`.
- PeerJS fornece sinalização WebRTC e canal de dados confiável.
- O monitor recebe uma ID temporária baseada em código de seis caracteres.
- QR contém a URL atual e o código de pareamento.
- A configuração remota fica na aba **Remoto** do painel de apresentação. O
  estado da conexão aparece como um indicador colorido no botão do painel.
- No controlador há leitura ao vivo quando o navegador permite, captura/foto
  do QR e entrada manual do código como alternativa. Câmera ao vivo pode exigir
  origem segura (HTTPS).
- Aprovação manual no monitor define validade por dias ou indefinidamente.
- O controlador envia objetos JSON validados com token da sessão.
- As abas **Bíblia** e **Letras** selecionam conteúdo no próprio dispositivo
  controlador; seleção e navegação são espelhadas no monitor.
- O canal transporta a música selecionada, o capítulo bíblico atual e as
  mudanças de posição.
- O monitor aplica comandos por evento interno ao módulo de apresentação.

## Configuração de rede

- STUN público: Google `stun.l.google.com:19302`.
- TURN: campos opcionais no controlador para URL, usuário e credencial.
- Automático: tentativa direta com sinalização PeerJS e preferência operacional
  por Wi-Fi local.
- Somente mesma rede: caminho local como preferência.
- Por redes diferentes: tentativa direta com candidatos STUN/TURN configurados.
- Falha não altera silenciosamente o modo selecionado.

## Aprovação e reconexão

- Uma única conexão ativa por monitor.
- A autorização contém token e data de expiração no `localStorage`.
- A revogação fecha o canal e impede novos comandos.
- Reconexão faz cinco tentativas com intervalos crescentes.
- Após cinco falhas, o indicador volta a desconectado e os controles locais do
  monitor ficam disponíveis.
- Comandos antigos não são enfileirados.

## Integração

O módulo de apresentação despacha `presentationRemoteLocalCommand` para
espelhar seleções, índices e rolagem no controlador. O módulo remoto envia os
comandos validados e despacha `presentationRemoteCommand` no monitor, que
reconhece `song`, `bible`, `index`, `scroll`, `prev`, `next` e `blank`, sem
navegar para fora da apresentação.

O evento `presentationRemoteControlled` oculta controles locais enquanto o
controle estiver aprovado. `presentationRemoteFullscreenExit` pede confirmação
antes da revogação e tenta restaurar tela cheia ao cancelar.
