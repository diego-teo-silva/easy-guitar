# Easy Guitar

Aplicação web interativa que anima as notas no braço da guitarra em tempo real a partir do upload (ou colagem) de uma tablatura ASCII de 6 cordas, com síntese de áudio via Web Audio API.

## Funcionalidades

- **Upload de tablaturas (`.txt` / `.tab`)**: arraste e solte um arquivo em qualquer lugar da tela, selecione pelo botão **Carregar Tablatura** ou cole/edite diretamente em texto.
- **Parser inteligente de tablaturas ASCII**:
  - Suporta múltiplos blocos de 6 cordas (`e, B, G, D, A, E`), casas de 1 ou 2 dígitos (`0` a `24`), acordes simultâneos, barras de compasso (`|`) e detecção automática de afinação (ex.: Drop D).
  - Reconhece técnicas de guitarra: `h` (Hammer-on), `p` (Pull-off), `/` e `\` (Slide), `b` (Bend), `~` (Vibrato) e `x` (nota abafada).
- **Animação realista no braço da guitarra (HTML5 Canvas)**:
  - Vibração física amortecida em cada corda tocada (a partir da casa pressionada até a ponte).
  - Ondas de impacto e marcadores luminosos com o nome da nota musical (`E`, `G`, `C#`, etc.).
  - Pré-visualização discreta da próxima nota para antecipar a movimentação dos dedos.
  - Interativo: clique em qualquer casa do braço para tocar e ouvir a nota.
- **Áudio sintetizado no navegador**: síntese de corda dedilhada (Karplus-Strong) com Web Audio API, metrônomo opcional e controle de volume.
- **Controles de estudo**: Play/Pause (`Espaço`), Reiniciar (`R`), avançar/voltar nota a nota (`←` / `→`), ajuste de BPM, velocidade (`0.5x`, `0.75x`, `1x`, `1.25x`), loop e linha do tempo sincronizada clicável.

## Como executar localmente

Como o projeto utiliza módulos ES (`type="module"`), basta servir a pasta com qualquer servidor HTTP estático:

```bash
# Usando Python 3
python3 -m http.server 8080

# Ou usando Node.js (npx)
npx serve .
```

Depois abra `http://localhost:8080` no navegador.
