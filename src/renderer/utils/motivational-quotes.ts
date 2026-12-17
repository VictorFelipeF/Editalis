import { diffDays, isValidLocalDateString, toLocalDateString } from '@shared/date';

export interface MotivationalQuote {
  readonly id: number;
  readonly text: string;
}

const QUOTE_EPOCH_DATE = '2026-01-01';

export const MOTIVATIONAL_QUOTES: readonly MotivationalQuote[] = [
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

/**
 * Selects one motivational quote deterministically for a local calendar date (YYYY-MM-DD),
 * cycling sequentially across all 30 quotes without skips on month/year boundaries.
 */
export function getDailyMotivationalQuote(dateStr: string = toLocalDateString()): MotivationalQuote {
  if (!isValidLocalDateString(dateStr)) {
    return MOTIVATIONAL_QUOTES[0];
  }

  const offset = diffDays(QUOTE_EPOCH_DATE, dateStr);
  const count = MOTIVATIONAL_QUOTES.length;
  const index = ((offset % count) + count) % count;
  return MOTIVATIONAL_QUOTES[index];
}
