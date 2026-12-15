import { Router } from 'express';
import { buildRuleBasedPraxiaMirror } from '../lib/avoidanceInsights.js';
import { PRAXIA_QUESTIONS } from '../lib/praxiaAnswers.js';
import { mondayOf } from '../lib/week.js';
import { asyncRoute } from '../lib/asyncRoute.js';
import { publicServerError } from '../lib/publicServerError.js';
import { reserveModelCall } from '../lib/modelRequestBudget.js';
import { reasoningEffortFor } from '../lib/modelReasoning.js';

/**
 * Insights router — mounted at /api/insights
 * Leituras pelo serviço (`services/personal/insights.js`) sobre a camada assíncrona; envelope igual ao da
 * rota antiga, congelada em `test-support/oracles/insightsRoute.bcbadad.js`.
 * Also exports registerPraxiaRoutes for POST /api/praxia/confront
 */
export function createInsightsRouter({ insights, getLocalDateString }) {
  if (!insights) throw new TypeError('createInsightsRouter: informe o serviço insights');
  const router = Router();

  router.get('/day-streak', asyncRoute(async (req, res) => {
    res.json(await insights.dayStreak());
  }));

  router.get('/year-map', asyncRoute(async (req, res) => {
    res.json(await insights.yearMap());
  }));

  router.get('/best-hours', asyncRoute(async (req, res) => {
    try {
      res.json(await insights.bestHours());
    } catch (error) {
      console.error('Best hours insights error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));

  router.get('/correlation', asyncRoute(async (req, res) => {
    try {
      res.json(await insights.correlation(req.query.days));
    } catch (error) {
      console.error('Correlation insights error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));

  router.get('/weekly', asyncRoute(async (req, res) => {
    try {
      const weekStart = mondayOf(req.query.week_start || req.query.date);
      const payload = await insights.weekly(weekStart, getLocalDateString());
      res.json(payload);
    } catch (error) {
      console.error('Weekly insights error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));

  router.get('/avoidance', asyncRoute(async (req, res) => {
    try {
      const today = req.query.date || getLocalDateString();
      const payload = await insights.avoidance(today);
      res.json(payload);
    } catch (error) {
      console.error('Avoidance insights error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));

  return router;
}

const GEMINI_CHAT_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
const DEFAULT_LLM_MODEL = 'gemini-3.5-flash';
const praxiaModel = () => process.env.FORJA_PRAXIA_MODEL || process.env.FORJA_PARSE_MODEL || DEFAULT_LLM_MODEL;

/** PRAXIS_DEMO_AI=live liga o modelo nas rotas de texto da conta demo (sempre pela cota). */
export const demoAiLiveFromEnv = () => process.env.PRAXIS_DEMO_AI === 'live';

/** Sem a ligação do modo demo a rota não monta: esquecer o escopo não pode liberar o modelo em silêncio. */
export function requireDemoScope(isDemoScope, registrar) {
  if (typeof isDemoScope !== 'function') {
    throw new TypeError(`${registrar}: informe isDemoScope (função que diz se a requisição é da conta demo)`);
  }
  return isDemoScope;
}

export function registerPraxiaRoutes(app, {
  insights, getLocalDateString, geminiApiKey, requestModel = fetch,
  isDemoScope, demoAiLive = demoAiLiveFromEnv,
}) {
  requireDemoScope(isDemoScope, 'registerPraxiaRoutes');
  const apiKey = geminiApiKey;
  // Conta demo: por padrão nada sai para o modelo; ligada por PRAXIS_DEMO_AI=live, passa pela cota.
  const demoBlocked = (req) => isDemoScope(req) && !demoAiLive();
  app.post('/api/praxia/ask', asyncRoute(async (req, res) => {
    const question = req.body?.question_id;
    if (!PRAXIA_QUESTIONS.includes(question)) {
      return res.status(400).json({ error: 'Escolha uma das perguntas da Praxis IA.' });
    }
    const { facts, phrasings } = await insights.ask(question, getLocalDateString());
    const answer = { answer_lines: phrasings.map(([first]) => first), facts, generated_by: 'regra' };
    if (!apiKey || demoBlocked(req) || !phrasings.some(group => group.length > 1)) return res.json(answer);
    // Todo pedido ao modelo passa pela franquia do dia (Fase 5, 8.5): o titular e a chave pelo teto de segurança.
    const model = praxiaModel();
    const release = reserveModelCall(app, req, res, { route: 'ask', model });
    if (!release) return;
    try {
      const response = await requestModel(GEMINI_CHAT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          model,
          reasoning_effort: reasoningEffortFor(model),
          messages: [
            { role: 'system', content: 'Você é a Praxis IA. Escolha a redação mais natural de cada grupo de frases equivalentes. Devolva JSON {"lines":[...]} com uma frase literal de cada grupo, na ordem recebida.' },
            { role: 'user', content: JSON.stringify(phrasings) },
          ],
          response_format: { type: 'json_object' }, temperature: 0.3,
        }),
      });
      if (response.ok) {
        const data = await response.json();
        release.record(model, data?.usage);
        const lines = JSON.parse(data.choices?.[0]?.message?.content || '{}').lines;
        if (Array.isArray(lines) && lines.length === phrasings.length && lines.every((line, i) => phrasings[i].includes(line))) {
          return res.json({ answer_lines: lines, facts, generated_by: 'modelo' });
        }
      }
    } catch { /* A leitura já terminou. As frases por regra continuam disponíveis. */ } finally {
      release();
    }
    return res.json(answer);
  }));

  app.post('/api/praxia/confront', asyncRoute(async (req, res) => {
    try {
      const today = req.body?.date || getLocalDateString();
      const note = String(req.body?.note || '').trim().slice(0, 500);
      // A leitura termina (transação fechada) antes de qualquer chamada externa.
      const avoidance = await insights.avoidance(today);
      const rulesMirror = buildRuleBasedPraxiaMirror(avoidance);

      if (!apiKey || demoBlocked(req)) {
        return res.json({ ...rulesMirror, avoidance_headline: avoidance.headline });
      }

      const model = praxiaModel();
      const release = reserveModelCall(app, req, res, { route: 'confront', model });
      if (!release) return;
      try {
        const context = [
          `Data: ${today}`,
          avoidance.headline,
          ...avoidance.bullets.slice(0, 6),
          note ? `Nota do usuário: ${note}` : '',
        ].filter(Boolean).join('\n');

        const llmRes = await requestModel(GEMINI_CHAT_URL, {
          method: 'POST',
          signal: AbortSignal.timeout(8000),
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            reasoning_effort: reasoningEffortFor(model),
            messages: [
              {
                role: 'system',
                content: `Você é a PraxIA, copiloto da Praxis. Tom: direto, parceiro, português BR, sem firula.
Não decide pelo usuário. Espelha padrões de evitação com gentileza e confronto honesto.
Responda APENAS JSON: {"lines": ["...", "..."]} com 3 a 5 frases curtas.
Sem listas numeradas dentro das strings. Sem emoji.`,
              },
              { role: 'user', content: context },
            ],
            response_format: { type: 'json_object' },
            temperature: 0.4,
          }),
        });

        if (llmRes.ok) {
          const data = await llmRes.json();
          release.record(model, data?.usage);
          const parsed = JSON.parse(data.choices?.[0]?.message?.content || '{}');
          const lines = Array.isArray(parsed.lines)
            ? parsed.lines.map((s) => String(s).trim()).filter(Boolean).slice(0, 5)
            : [];
          if (lines.length) {
            return res.json({
              source: 'llm',
              lines,
              avoidance_headline: avoidance.headline,
            });
          }
        } else {
          console.error('PraxIA LLM failed: HTTP', llmRes.status);
          await llmRes.body?.cancel();
        }
      } catch (llmErr) {
        console.error('PraxIA confront error:', llmErr?.name || 'Error');
      } finally {
        release();
      }

      res.json({ ...rulesMirror, avoidance_headline: avoidance.headline });
    } catch (error) {
      console.error('PraxIA confront error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));
}
