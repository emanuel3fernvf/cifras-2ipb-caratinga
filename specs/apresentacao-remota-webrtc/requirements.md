# Especificação: controle remoto da apresentação via WebRTC

## Estado

**Implementação inicial disponível; validação física pendente.**

## Contexto

O projeto de cifras tem um modo de apresentação iniciado a partir do índice de
um evento. Esta especificação propõe controlar essa apresentação usando um
segundo dispositivo: o monitor permanece exibindo a apresentação, enquanto o
controlador escolhe uma música/letra ou um endereço bíblico.

O site é publicado como conteúdo estático no GitHub Pages. A solução não deve
depender de um servidor de aplicação hospedado. O repositório também contém um
servidor Python para uso local, mas não se deve presumir que ele esteja
disponível como serviço online ou que já implemente sinalização WebRTC.

## Objetivo

Permitir que um **controlador** envie uma seleção para um **monitor** e que o
monitor atualize o conteúdo sem sair do modo de apresentação. A conexão deve
preferir a mesma rede quando disponível, permitir escolha explícita entre
conexão na mesma rede e por redes diferentes e exibir o estado e o tipo de
conexão.

## Requisitos confirmados

1. Há dois papéis: **controlador**, que escolhe conteúdo, e **monitor**, que o
   apresenta.
2. O controlador pode selecionar uma letra/música ou um endereço bíblico para
   exibição no monitor.
3. O monitor permanece no modo de apresentação ao receber uma seleção. Receber
   conteúdo não deve navegar para fora da apresentação.
4. Deve haver preferência por conexão local quando disponível.
5. O usuário pode escolher entre conexão na mesma rede e conexão por redes
   diferentes, com uma opção automática que prefira a mesma rede.
6. A interface deve mostrar o status e distinguir conexão na mesma rede de
   conexão por redes diferentes.
7. Este documento é somente uma especificação; não implementar sem autorização
   explícita posterior.

## Decisões respondidas

| Código | Decisão |
|---|---|
| Q1 | Android, iOS e navegadores devem poder atuar nos dois papéis. |
| Q2 | O controlador envia o texto completo da letra ao monitor. |
| Q3 | O controlador também envia os dados/texto bíblico, como no fluxo atual; o monitor não resolve a referência por conta própria. |
| Q4 | Oferecer automático (preferir mesma rede), somente mesma rede e por redes diferentes. Evitar o rótulo “não local”. |
| Q5 | Desejo de atender todos os cenários de rede possíveis; a viabilidade está limitada pela decisão de não usar serviços online (Q14). |
| Q6 | Não usar servidor online; manter compatibilidade com publicação estática no GitHub Pages. |
| Q7 | Pareamento por QR/código temporário, aprovado no monitor. O monitor configura validade em dias ou “Tempo indeterminado”. |
| Q8 | O controlador escolhe conteúdo, navega slides/estrofes/versos, limpa a tela e pode encerrar a apresentação. Encerrar limpa a tela, mas não termina o controle. O monitor não mostra controles enquanto controlado; pode desativar o controle e recuperar os controles locais. |
| Q9 | Alvo: tela sempre ligada e apresentação em tela cheia. Uma saída da tela cheia deve pedir confirmação para parar de ser controlado. |
| Q10 | Depois de tentativas limitadas sem conexão, manter o texto e devolver a interface local ao usuário para pesquisar, sair ou continuar usando o monitor. |
| Q11 | Uma sessão por vez: um controlador para um monitor. |
| Q12 | O agente deve propor uma visualização útil do status. |
| Q13 | Prioridade: uso em Wi-Fi local e atualização com a menor latência possível. |
| Q14 | C — permitir sinalização online e TURN. PeerJS Cloud para sinalização e TURN configurável. |

## Relação com funcionalidades existentes

- O modo de apresentação atual é descrito em
  `specs/modo-apresentacao-indice/requirements.md`. Esta proposta deve
  complementá-lo: o controlador remoto troca o conteúdo que o monitor já
  apresenta, sem substituir o fluxo local de seleção e navegação.
- O projeto tem um servidor Python para acesso na rede local, especificado em
  `specs/servidor-android-rede-local/requirements.md`. Seu papel na descoberta
  e sinalização entre pares ainda precisa ser decidido; não assumir que
  WebRTC esteja implementado nesse servidor.
- O comportamento para abrir endereços bíblicos, a tradução usada e a
  disponibilidade dos dados no monitor dependem de decisão e validação no
  projeto.

## Fluxo proposto

1. O usuário abre o modo **Monitor** no dispositivo ligado à tela/projetor e o
   modo **Controlador** no outro dispositivo.
2. Os dispositivos pareiam e estabelecem uma sessão.
3. O usuário escolhe **Automático (preferir mesma rede)**, **Somente mesma
   rede** ou **Por redes diferentes (conexão direta)**.
4. O controlador escolhe uma música/letra ou informa/seleciona uma referência
   bíblica e envia a seleção.
5. O monitor carrega e apresenta o conteúdo dentro da apresentação atual.
6. Ambos mostram o estado da sessão. Se houver desconexão, o monitor mantém o
   último conteúdo exibido e informa que a conexão foi interrompida.

## Requisitos funcionais preliminares

### RF-01 — Papéis e pareamento

O usuário consegue iniciar cada dispositivo como controlador ou monitor e
estabelecer uma sessão entre eles por QR/código temporário. O monitor aprova o
controlador e define a validade em dias ou como **Tempo indeterminado**.

### RF-02 — Envio de seleção

O controlador consegue enviar uma música/letra ou endereço bíblico. O monitor
envia o texto completo e os dados necessários à apresentação, sem exigir que o
monitor busque a música ou resolva a referência bíblica. A atualização não fecha
nem abandona o modo de apresentação.

### RF-03 — Continuidade da apresentação

Uma seleção recebida não deve provocar navegação para uma página de cifra fora
do modo de apresentação. Em falha ou desconexão, o monitor preserva o conteúdo
que já estava visível e oferece uma indicação compreensível do estado.

### RF-04 — Modo de conexão

O usuário pode escolher entre:

- **Automático (preferir mesma rede)**: tentar primeiro conexão local e, se
  permitido pelas decisões técnicas, tentar conexão direta entre redes.
- **Somente mesma rede**: não tentar caminhos entre redes diferentes.
- **Por redes diferentes (conexão direta)**: tentar conexão direta sem
  encaminhar o tráfego por um servidor online.

A interface deve distinguir modo escolhido, caminho efetivamente conectado e
indisponibilidade. Não fazer fallback silencioso que contrarie uma escolha
explícita. A expressão “por redes diferentes” substitui “não local”; ela não
deve sugerir que a conexão funciona em toda topologia de rede.

### RF-05 — Status

Exibir estados equivalentes a: desconectado, conectando, conectado na mesma
rede, conectado por redes diferentes e conexão interrompida. A proposta visual
é um indicador compacto com texto e cor, que abre detalhes com dispositivo
pareado, caminho, latência aproximada, horário do último conteúdo recebido e
validade restante da autorização. Cor não deve ser a única forma de comunicar
o estado.

### RF-06 — Reconexão

Se a conexão inicial ou uma reconexão falhar, fazer até cinco tentativas em
aproximadamente 30 segundos, com intervalos crescentes. Depois disso, manter o
último texto na tela, encerrar o estado de controle remoto e devolver ao usuário
os controles locais para pesquisar, sair ou continuar usando a apresentação.
Mostrar uma ação explícita para tentar parear/conectar novamente. Não enfileirar
comandos antigos para execução tardia.

### RF-07 — Autorização temporária do controlador

O monitor exibe um QR/código temporário para iniciar o pareamento e precisa
aprovar cada controlador antes de entregar o controle. Ao aprovar, o usuário
define a duração da autorização em dias ou escolhe **Tempo indeterminado**.
Uma autorização expirada ou revogada não pode continuar controlando o monitor.
“Tempo indeterminado” permanece até revogação explícita.

### RF-08 — Controles remotos e saída do controle

Enquanto controlado, o monitor oculta seus controles de apresentação. O
controlador pode selecionar conteúdo, navegar entre slides/estrofes/versos,
limpar a tela e encerrar a apresentação. **Encerrar a apresentação** deixa a
tela vazia, mas mantém o pareamento e o controle remoto ativos.

Se o usuário tirar o monitor da tela cheia, apresentar uma confirmação para
parar de ser controlado. Se confirmar, revogar/liberar o controle e restaurar os
controles locais; se cancelar, tentar retornar à tela cheia e manter a sessão.
O monitor também deve poder desabilitar o controle explicitamente.

### RF-09 — Tela ligada e tela cheia

O monitor deve solicitar tela cheia e manter a tela ligada durante a sessão
controlada, quando o navegador e o dispositivo permitirem. Ao detectar saída
da tela cheia, aplicar RF-08. Se a plataforma não permitir tela cheia ou tela
ligada contínua, informar a limitação sem encerrar ou ocultar o conteúdo.

### RF-10 — Desempenho

A prioridade é a rede Wi-Fi local. A meta inicial para validação é que, em uma
rede local estável, o texto enviado apareça no monitor em até 500 ms no
percentil 95, medidos da ação de envio até a atualização visível. O valor é uma
meta a validar em dispositivos representativos, não uma garantia para qualquer
rede ou aparelho.

## Considerações técnicas a validar

- O canal de dados WebRTC pode enviar o texto completo e os comandos de
  navegação, sem exigir que o monitor busque a letra ou resolva a referência
  bíblica.
- WebRTC precisa trocar informações de sessão (sinalização). Um QR pode
  transportar uma oferta/resposta sem servidor de sinalização, mas pode exigir
  troca de QR nos dois sentidos e nova troca de dados quando candidatos ICE
  mudarem. O fluxo precisa ser validado antes de fechar a UX.
- Sem serviço de sinalização online, STUN ou TURN, a conexão direta entre redes
  diferentes não é garantida. Firewalls, NATs e isolamento Wi-Fi podem impedir
  a conexão. TURN retransmite tráfego e requer um serviço alcançável; portanto,
  conflita com a decisão de não usar servidor online.
- “Todos os cenários de rede possíveis” não pode ser garantido ao mesmo tempo
  que a proibição de qualquer serviço online. A decisão pendente Q14 registra
  esse conflito e pede a prioridade final.
- O site permanece estático no GitHub Pages. O servidor Python local não deve
  ser tratado como serviço remoto; avaliar separadamente se ele pode ajudar no
  pareamento quando ambos os aparelhos estiverem na mesma rede.
- Alvo de plataformas: Android, iOS e navegadores nos dois papéis. Validar
  suporte a WebRTC, câmera/QR, tela cheia, Screen Wake Lock e comportamento ao
  alternar aplicativos. Navegadores podem limitar ou revogar tela cheia e tela
  ligada; “sempre ligada” é um objetivo de produto, mas pode não ser garantível
  em todas as combinações.
- O monitor renderiza o texto recebido e a estrutura necessária para dividir a
  apresentação em slides/estrofes/versos. O conteúdo enviado deve ser validado
  para evitar comandos malformados ou conteúdo inesperado.

## Critérios de aceite preliminares

1. Controlador e monitor funcionam nos papéis acordados para Android, iOS e
   navegadores compatíveis.
2. Com uma sessão ativa, texto enviado pelo controlador aparece no monitor sem
   sair do modo de apresentação.
3. O controlador navega slides/estrofes/versos; limpar e encerrar deixam o
   monitor vazio sem encerrar o controle.
4. O monitor aprova o controlador e a autorização expira na quantidade de dias
   configurada ou permanece até revogação quando “Tempo indeterminado” estiver
   selecionado.
5. O monitor oculta seus controles enquanto controlado e pede confirmação
   quando o usuário sai da tela cheia.
6. O usuário pode escolher os modos de conexão com rótulos claros e distinguir
   caminho local, conexão por redes diferentes, desconexão e tentativa.
7. Em perda de conexão, após as tentativas definidas, o texto permanece e os
   controles locais são restaurados.
8. Em Wi-Fi local estável e dispositivos de referência, medir se a meta de
   latência de 500 ms no percentil 95 é atingida.
9. Falhas por restrição de rede ou navegador são informadas claramente; não se
   comunica conexão bem-sucedida sem confirmação do canal.

## Decisão técnica resolvida

As respostas Q1–Q13 foram incorporadas. A decisão Q14 foi definida como opção C:

**Q14 — Prioridade entre alcance e ausência de serviços online:**

- **a) Sem serviço online, conexão direta de melhor esforço.** Parear por troca
  de QR/código, priorizar a mesma rede e informar quando outra rede não permitir
  a conexão. Não promete funcionar em todos os NATs/firewalls. **Recomendado se
  a proibição de serviço online for absoluta.**
- **b) Permitir STUN público, sem TURN nem retransmissão de conteúdo.** Pode
  melhorar a conexão entre redes, mas depende de um serviço de terceiros e não
  garante todos os cenários.
- **c) Permitir serviço online de sinalização e TURN.** Amplia a compatibilidade
  e pode retransmitir dados, mas exige hospedagem, custo e altera a decisão de
  não usar servidor online.

## Próxima etapa

Com as respostas, revisar requisitos e critérios de aceite, decidir a
arquitetura de pareamento/sinalização e então detalhar a implementação em
documentos próprios. Implementação somente após autorização explícita.
