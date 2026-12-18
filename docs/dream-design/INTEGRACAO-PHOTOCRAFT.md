# Plano: motor do PhotoCraft no Dream Design

## Objetivo

Dar ao Dream Design edição manual de imagem no nível do Photoshop (camadas raster, máscaras,
camadas de ajuste, estilos de camada, filtros, pincéis, seleções, PSD) sem perder o que o Doop tem:
canvas multiplayer, frames HTML, MCP e agentes.

## Como o PhotoCraft é organizado (o que aproveitamos)

- `crates/doc`, `crates/engine*`, `crates/raster`, `crates/compose`, `crates/paint`, `crates/ops`,
  `crates/color`, `crates/format`/`io` (PSD, TIFF, ORA, XCF, KRA…): **motor puro em Rust, sem UI**.
  É isto que vem para o Dream Design.
- Um registro de **500+ comandos** (`filter.sharpen.smartSharpen`, `layer.newAdjustmentLayer.curves`…)
  que a UI, a CLI, o canal JSON e o servidor MCP chamam igualmente (`crates/automation`).
- `crates/ui-egui` e `apps/photocraft-web`: a interface egui. **Não** vem — a interface será a do
  Dream Design (React), para manter um visual só.
- O motor já compila para `wasm32-unknown-unknown` (`rust-toolchain.toml`), com compositor CPU de
  referência e compositor GPU em wgpu (WebGPU com fallback WebGL2).

## Arquitetura proposta

```
Dream Design (React)                         Dream Design server (Node)
 ├─ Canvas / Frames HTML  (Doop)              ├─ MCP do Doop (frames, tokens, componentes…)
 ├─ NOVO: frame "Imagem" (raster)             └─ NOVO: ferramentas MCP photo_* que repassam
 │    └─ <canvas> desenhado pelo                   comandos ao motor (headless, Node + WASM)
 │       dream-photo-engine (WASM)
 ├─ Painel Layers estilo Photoshop
 │    (camadas raster/ajuste/máscara do motor)
 └─ Barra de ferramentas e painéis de ajuste
      em React, chamando comandos do motor
```

1. **Crate `dream-photo-engine`** (pronto, em `photo-engine/`): uma fachada `wasm-bindgen` sobre
   `photocraft-engine::Session`, com o PhotoCraft fixado num commit por dependência git. API:
   `open(nome, bytes)`, `commands()`, `run(id, paramsJson)`, `inspect()`, `documents()`,
   `select(i)`, `undo()/redo()`, `renderPng(ladoMax)`, `save(formato)`. JSON atravessa como texto.
   `bun run build:photo-engine` (`scripts/build-photo-engine.mjs`) compila com `cargo` e
   `wasm-bindgen-cli` para `public/photo-engine/` (fora do git); `src/lib/photoEngine.ts`
   (`PhotoSession`) carrega sob demanda. Pincel e borracha usam o comando `paint.stroke` com os pontos do traço,
   sem mudança no motor.
2. **Tipo de frame "Imagem"** no Dream Design: guarda o documento no formato nativo `.pcraft`
   (ou PSD) como asset no storage do Doop (`server/storage.ts`); o HTML do frame mostra o render
   achatado (PNG), então exportação, protótipos e agentes continuam funcionando.
3. **Modo edição de imagem**: duplo clique no frame Imagem abre o editor (ferramentas à esquerda,
   Layers/Ajustes/Histórico à direita) usando os componentes de UI do Dream Design.
4. **Agentes**: novas ferramentas MCP `photo_list_commands`, `photo_run`, `photo_layers`,
   `photo_screenshot`, mapeadas no registro de comandos do PhotoCraft. O agente edita a foto com os
   mesmos comandos que o usuário usa.
5. **Multiplayer**: na primeira versão o frame Imagem tem um editor por vez (trava de edição, como os
   frames do Doop já fazem); as outras pessoas veem o render atualizado a cada salvamento.

## Etapas

| #   | Entrega                                                                                                                                                                                                                                                                                               | Pré-requisito |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 1   | ✅ Rust 1.100 + alvo wasm32 + `wasm-bindgen-cli`; motor compilado para WASM                                                                                                                                                                                                                           | —             |
| 2   | ✅ Fachada `dream-photo-engine` + teste nativo (`cargo test`) e do WASM (`tests/photoEngine.test.ts`)                                                                                                                                                                                                 | 1             |
| 3   | ✅ Frame "Imagem": PSD/PSB/.pcraft/KRA/ORA/XCF/PDN/Affinity soltos, colados ou importados viram um frame com o render (PNG) e o documento `.pcraft` como asset (`data-doop-photo` na `<img>`). PNG/JPG comuns continuam imagens simples e ganham o `.pcraft` quando forem abertos no editor (etapa 4) | 2             |
| 4   | ✅ Editor de imagem (primeira versão): mover, pincel, borracha, Layers, Ajustes, desfazer/refazer; salva PNG + `.pcraft` na camada. Falta: seleção, texto                                                                                                                                             | 3             |
| 5   | ✅ Ferramentas MCP `photo_commands`, `photo_inspect`, `photo_edit`: o motor roda no servidor numa worker thread                                                                                                                                                                                       | 2             |
| 6   | Filtros, estilos de camada, máscaras e o resto do catálogo de comandos                                                                                                                                                                                                                                | 4             |

## Riscos

- **Tamanho do WASM**: hoje 66 MB (opt-level "s", sem `wasm-opt`). O PhotoCraft web chega a ~24 MB com
  o perfil `wasm-release` dele (opt-level "z" por crate) e `wasm-opt -Oz`; aplicar isso antes de publicar.
  Carregar sob demanda só ao abrir um frame Imagem.
- **Versão do Rust**: o PhotoCraft fixa Rust 1.100 e um fork do egui; a fachada deve depender só dos
  crates de motor para evitar puxar a UI egui.
- **PhotoCraft é alfa**: acompanhar os releases upstream; manter o motor como dependência
  (submódulo git ou dependência `git =` no Cargo) em vez de copiar o código, para receber correções.
