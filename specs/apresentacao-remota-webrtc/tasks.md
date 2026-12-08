# Plano de implementação — apresentação remota WebRTC

## Entrega inicial

- [x] Documento de arquitetura e decisão Q14.
- [x] Carregador compartilhado para o módulo remoto.
- [x] Identificador visual de status, modo e conexão.
- [ ] Pareamento por QR/código temporário ponta a ponta.
- [ ] Aprovação e validade da autorização no monitor.
- [ ] TURN configurável e distinção efetiva dos caminhos.
- [ ] Reconexão limitada e restauração dos controles locais.
- [ ] Tela cheia, tela ligada e confirmação de saída.
- [ ] Pesquisa de música e envio de texto bíblico completo.
- [ ] Testes automatizados do protocolo e integração.

## Verificação

- Testar aproximação/latência em Wi-Fi local com dois dispositivos.
- Validar QR em Android, iOS e navegador desktop.
- Validar aprovação, expiração e revogação.
- Validar STUN/TURN configurado em redes diferentes.
- Validar saída de tela cheia e restauração do controle local.
- Validar timeout de cinco tentativas e manutenção do último conteúdo.
