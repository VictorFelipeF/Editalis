import { describe, expect, it } from 'vitest';
import { addDays, toLocalDateString } from '@shared/date';
import {
  MOTIVATIONAL_QUOTES,
  getDailyMotivationalQuote
} from '../../src/renderer/utils/motivational-quotes';

const EXPECTED_QUOTES: ReadonlyArray<{ id: number; text: string }> = [
  { id: 1, text: 'Pequenos avanços diários constroem grandes resultados.' },
  { id: 2, text: 'A constância vence o talento quando o talento não se dedica.' },
  { id: 3, text: 'Um capítulo hoje é um passo a menos até o seu objetivo.' },
  { id: 4, text: 'Não espere motivação: comece, e o ritmo vem junto.' },
  { id: 5, text: 'Estudar um pouco todos os dias transforma o difícil em rotina.' },
  { id: 6, text: 'O seu futuro agradece o esforço que você faz agora.' },
  { id: 7, text: 'Disciplina é escolher o que você mais quer no lugar do que quer agora.' },
  { id: 8, text: 'Cada página lida é um investimento que ninguém tira de você.' },
  { id: 9, text: 'O segredo não é estudar até a exaustão, mas voltar todos os dias.' },
  { id: 10, text: 'Grandes metas se conquistam em sessões curtas e bem feitas.' },
  { id: 11, text: 'Silencie as distrações; a sua atenção vale ouro.' },
  { id: 12, text: 'Respire fundo, escolha uma tarefa e dê o primeiro passo.' },
  { id: 13, text: 'Qualidade de foco supera horas apenas olhando para o conteúdo.' },
  { id: 14, text: 'Uma questão de cada vez — você não precisa resolver tudo agora.' },
  { id: 15, text: 'Menos pressa, mais presença no que você está aprendendo.' },
  { id: 16, text: 'Organize a mente antes de começar a revisão.' },
  { id: 17, text: 'O minuto mais difícil do estudo é sempre o primeiro.' },
  { id: 18, text: 'Foco no processo; o resultado vem como consequência.' },
  { id: 19, text: 'Troque a preocupação por ação: comece pelo tópico mais simples.' },
  { id: 20, text: 'A clareza nasce quando você dedica tempo de verdade a um assunto.' },
  { id: 21, text: 'Errar faz parte do treino — é assim que o cérebro fixa o caminho certo.' },
  { id: 22, text: 'Aquilo que hoje parece complicado logo será o seu ponto forte.' },
  { id: 23, text: 'Não compare o seu começo com o meio do caminho de outra pessoa.' },
  { id: 24, text: 'Ter dúvidas não é sinal de fraqueza, é sinal de que você está aprendendo.' },
  { id: 25, text: 'Você já superou desafios que antes pareciam grandes demais.' },
  { id: 26, text: 'Aprender algo novo muda a forma como você enxerga o mundo.' },
  { id: 27, text: 'O cansaço passa; o conhecimento fica.' },
  { id: 28, text: 'Confie no seu ritmo: avançar devagar ainda é avançar.' },
  { id: 29, text: 'Todo especialista já foi alguém tentando entender o básico.' },
  { id: 30, text: 'Hoje é um ótimo dia para dominar algo que você ainda não sabia ontem.' }
];

describe('motivational quotes catalog and daily selector', () => {
  it('contains all 30 user-supplied quotes verbatim with sequential IDs 1..30 and unique texts', () => {
    expect(MOTIVATIONAL_QUOTES).toHaveLength(30);
    expect(MOTIVATIONAL_QUOTES).toEqual(EXPECTED_QUOTES);
    expect(new Set(MOTIVATIONAL_QUOTES.map((q) => q.text)).size).toBe(30);
  });

  it('returns the same quote deterministically for a given local date and anchors epoch 2026-01-01 to ID 1', () => {
    const first = getDailyMotivationalQuote('2026-12-09');
    const second = getDailyMotivationalQuote('2026-12-09');
    expect(second).toBe(first);
    expect(getDailyMotivationalQuote('2026-01-01')).toEqual(EXPECTED_QUOTES[0]);
  });

  it('cycles through all 30 quotes sequentially across month, leap-year, and year boundaries without skips or duplicates', () => {
    const thirtyDayIds = Array.from({ length: 30 }, (_, dayOffset) =>
      getDailyMotivationalQuote(addDays('2026-02-15', dayOffset)).id
    );
    expect(new Set(thirtyDayIds).size).toBe(30);
    expect(getDailyMotivationalQuote(addDays('2026-02-15', 30)).id).toBe(thirtyDayIds[0]);

    const feb28Id = getDailyMotivationalQuote('2028-02-28').id;
    const feb29Id = getDailyMotivationalQuote('2028-02-29').id;
    const mar01Id = getDailyMotivationalQuote('2028-03-01').id;
    expect(feb29Id).toBe((feb28Id % 30) + 1);
    expect(mar01Id).toBe((feb29Id % 30) + 1);

    const dec31Id = getDailyMotivationalQuote('2026-12-31').id;
    const jan01Id = getDailyMotivationalQuote('2027-01-01').id;
    expect(jan01Id).toBe((dec31Id % 30) + 1);
  });

  it('wraps pre-epoch dates (negative day offsets) cleanly without returning undefined', () => {
    expect(getDailyMotivationalQuote('2025-12-31')).toEqual(EXPECTED_QUOTES[29]);
    expect(getDailyMotivationalQuote('2025-12-02')).toEqual(EXPECTED_QUOTES[0]);
  });

  it('falls back to quote 1 on invalid date strings and defaults to today when dateStr is omitted', () => {
    expect(getDailyMotivationalQuote('')).toEqual(EXPECTED_QUOTES[0]);
    expect(getDailyMotivationalQuote('2026-02-30')).toEqual(EXPECTED_QUOTES[0]);
    expect(getDailyMotivationalQuote('not-a-date')).toEqual(EXPECTED_QUOTES[0]);

    const todayStr = toLocalDateString();
    expect(getDailyMotivationalQuote()).toBe(getDailyMotivationalQuote(todayStr));
  });
});
