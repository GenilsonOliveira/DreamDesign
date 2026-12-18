<p align="center"><img src="public/logo.png" width="96" alt="Dream Design"></p>

<h1 align="center">Dream Design</h1>

<p align="center">
  Crie e edite protótipos, artes e posts num canvas multiplayer — com a mão, como no Photoshop,
  ou com agentes de IA via MCP.
</p>

Dream Design une o melhor de dois projetos abertos:

- **[Doop](https://github.com/doop-design/doop)** — o canvas multiplayer, os frames HTML, o servidor
  MCP e os agentes (Claude Code, Codex, ChatGPT, Cursor…).
- **[PhotoCraft](https://github.com/storytold/photocraft)** — o motor de edição de imagem no estilo
  Photoshop (camadas, máscaras, ajustes, filtros, pincéis, PSD), em integração.

## Começar

Requer **Node 26.13.1** e **Bun 1.4.5**.

```bash
bun install
bun run dev
```

- App: http://localhost:4300
- API, WebSocket e MCP: http://localhost:4400

## Documentação

- [Decisões do fork e o que já mudou](docs/dream-design/README.md)
- [Plano de integração do motor do PhotoCraft](docs/dream-design/INTEGRACAO-PHOTOCRAFT.md)
- [README original do Doop](docs/dream-design/README-DOOP-ORIGINAL.md) — referência completa de
  recursos, agentes e self-hosting

## Licença

AGPL-3.0 (ver [LICENSE](LICENSE)). Créditos e licenças dos projetos de origem em [NOTICE.md](NOTICE.md).
