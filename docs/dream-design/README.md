# Dream Design — decisões do fork

Dream Design une dois projetos abertos:

|            | Doop                                                              | PhotoCraft                                                                               |
| ---------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| O que traz | Visual, canvas multiplayer, MCP, agentes, frames HTML, protótipos | Edição manual estilo Photoshop: camadas raster, máscaras, ajustes, filtros, pincéis, PSD |
| Stack      | React 19 + TypeScript, Node 26, Express, Postgres/PGlite          | Rust (24 crates), egui, wgpu; compila para WebAssembly                                   |
| Licença    | AGPL-3.0                                                          | MIT ou Apache-2.0                                                                        |

**Base escolhida: Doop.** O Dream Design é o Doop rebatizado, e o motor do PhotoCraft entra como
módulo WebAssembly. Resultado: o projeto inteiro é AGPL-3.0 (ver `NOTICE.md` na raiz).

## O que já foi feito (fase 1)

1. **Rebranding da interface**: todo texto visível "Doop" virou "Dream Design" (inclusive as
   traduções `pt-BR`, `en`, `ru`, `zh-CN` em `src/lib/i18n/`), título, metadados, logotipo novo
   (lua crescente + estrela) e favicons.
2. **Camadas no estilo Photoshop**: dentro de cada frame o painel Layers mostrava os elementos na
   ordem do HTML, ou seja, o elemento que fica _atrás_ aparecia _no topo_. Agora cada nível lista
   o elemento da frente primeiro (o último no HTML é a primeira linha), igual ao Photoshop:
   - arrastar uma camada para a linha _acima_ de outra coloca ela _na frente_ dessa;
   - soltar _dentro_ de um grupo coloca a camada no topo do grupo;
   - ⌥↑ / ⌥↓ sobe / desce a camada na pilha visual.
     Código: `src/components/LayersPanel.tsx` (`visibleRows`, `targetOf`, atalhos de teclado).
3. **Mantido de propósito**: identificadores internos `data-doop-*`, `<doop-use>`, `DOOP_ATTR`,
   a chave `doop-theme` do localStorage, o pacote `@doop-design/cli`. Trocar isso quebraria canvases
   salvos e os agentes; pode ser feito depois com uma migração.

## Fase 2 — motor do PhotoCraft dentro do Dream Design

Ver [INTEGRACAO-PHOTOCRAFT.md](INTEGRACAO-PHOTOCRAFT.md). Etapas 1 e 2 prontas: o motor compila para
WebAssembly e roda no navegador. Para compilá-lo (só quem mexe no motor precisa de Rust):

```powershell
$env:PATH = "F:\Dream Design\.tools\node-v26.13.1-win-x64;$env:USERPROFILE\.cargo\bin;$env:PATH"
bun run build:photo-engine
```

## Como rodar

O Doop exige **Node 26.13.1** (`.node-version`) e **Bun 1.4.5**. Nesta máquina há um Node 26 portátil
em `F:\Dream Design\.tools\node-v26.13.1-win-x64` (o Node 24 instalado no sistema não serve).

```powershell
$env:PATH = "F:\Dream Design\.tools\node-v26.13.1-win-x64;$env:PATH"
cd "F:\Dream Design\dream-design"
bun install
bun run dev
```

App em http://localhost:4300, API/MCP em http://localhost:4400.
