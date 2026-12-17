<p align="center">
  <img src="build/icons/128x128.png" alt="Editalis" width="96" height="96" />
</p>

# Editalis

Aplicativo desktop pessoal e offline para monitoramento de horas líquidas de estudo, edital verticalizado, ciclo, revisões espaçadas, flashcards e simulados.

---

## Recursos

- **Hoje e Cronômetro:** cronômetro de horas líquidas nos modos livre e Pomodoro, modo foco em tela cheia, anotações por sessão, acompanhamento de metas diária e semanal, contagem regressiva até a data da prova, ritmo dos últimos 14 dias, mapa de consistência global e sequência de dias estudados.
- **Edital Verticalizado:** organização por planos de estudo, matérias e tópicos (com criação em lote), acompanhamento de conclusão e arquivamento sem perda de histórico.
- **Ciclo de Estudos:** planejamento de metas de horas por matéria com virada de ciclo e registro de histórico de voltas concluídas.
- **Revisões Espaçadas:** agendamento automático de revisões com intervalos configuráveis por plano (padrão `1d`, `7d`, `30d`), controle de atrasos e reagendamento rápido.
- **Flashcards:** baralhos globais por tema com criação contínua, busca instantânea, atalhos de teclado na prática livre e opção de refazer apenas os cartões errados.
- **Simulados:** registro de simulados completos com pontuação, tempo dedicado e acompanhamento de evolução.
- **Estatísticas e Histórico:** indicadores por período, gráficos de horas diárias e por matéria, desempenho em questões (incluindo tópicos mais frágeis), tendência de foco e dificuldade, e gerenciamento completo do histórico de sessões.
- **Múltiplos Planos e Temas:** alternância rápida entre planos de estudo pela barra lateral recolhível e suporte aos temas **Claro**, **Escuro** e **Sistema**.

## Privacidade e Dados Locais

O Editalis funciona **100% offline**, sem criação de conta nem envio de dados para servidores externos. Todo o histórico fica salvo localmente em um banco SQLite em:

```text
~/.config/monitor-de-estudos/monitor-de-estudos.db
```

## Instalação e Atualizações Automáticas

Para instalar o Editalis no **Ubuntu/Debian (`x64`)** sem terminal nem compilação:

1. Baixe o pacote `.deb` mais recente em [GitHub Releases](https://github.com/VictorFelipeF/Editalis/releases/latest).
2. Abra o arquivo `.deb` pelo instalador gráfico do sistema para concluir a instalação.

Na versão instalada (`.deb`), o Editalis verifica automaticamente ao abrir se há uma versão mais nova nas GitHub Releases (consultando apenas o manifesto leve `latest-linux.yml`, sem download em segundo plano). Quando houver atualização disponível:

- O botão focal **Instalar vX.Y.Z e reiniciar** aparece no topo da tela ao lado do plano de estudo ativo, e o card **Atualizações do aplicativo** fica acessível em **Configurações**.
- Ao clicar em **Instalar e reiniciar** (ou **Instalar vX.Y.Z e reiniciar**), o aplicativo baixa o `.deb`, valida a integridade `SHA-512`, solicita sua senha do sistema via janela gráfica (`pkexec`), aplica a atualização e reinicia preservando todo o histórico no SQLite.

## Tecnologias

- **Desktop:** Electron, `electron-vite`, `electron-builder` (`.deb` para Linux `x64`)
- **Interface:** React 19, TypeScript, Tailwind CSS v4, Zustand, Recharts, Lucide Icons
- **Dados e Validação:** SQLite nativo (`node:sqlite`), Zod
- **Testes:** Vitest

## Pré-requisitos

- **Linux (`x64`)** (empacotamento `.deb` configurado para Ubuntu/Debian)
- **Node.js 24+** (necessário para suporte ao módulo nativo `node:sqlite`) e **npm**

## Desenvolvimento

```bash
# Instalar dependências
npm install

# Executar em modo de desenvolvimento
npm run dev

# Executar a suíte de testes
npm test

# Verificar tipagem TypeScript (main, preload e renderer)
npm run typecheck

# Gerar build de produção
npm run build
```

## Empacotamento (`.deb` para Ubuntu/Debian)

```bash
# Gerar o pacote .deb em dist/
npm run dist:deb

# Instalar localmente
sudo apt install ./dist/monitor-de-estudos_1.0.0_amd64.deb
```

## Licença

Distribuído sob a licença **MIT**. Veja [LICENSE](LICENSE) para mais detalhes.
