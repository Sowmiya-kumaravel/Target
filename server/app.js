import express from 'express';
import { inTransaction } from './db.js';
import { START, END } from '../shared/year.js';
import { MAX_PROOF_MB, acceptedTypes } from '../shared/proof.js';
import { SESSION_COOKIE, SESSION_DAYS, createAuth, readCookie } from './auth.js';

const localHosts = new Set(['127.0.0.1', 'localhost']);
const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});

function localDate(date) {
  const { year, month, day } = Object.fromEntries(calendar.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${year}-${month}-${day}`;
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requiredText(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new RequestError(400, `${label} must be between 1 and ${max} characters.`);
  }
  return value.trim();
}

function isYearDate(value) {
  if (typeof value !== 'string' || !/^2027-\d{2}-\d{2}$/.test(value) || value < START || value > END) {
    return false;
  }
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function listGoals(db, today) {
  const { rows } = await db.query(`
    SELECT g.id, g.title, g.completed_on::text AS "completedOn", g.missed_reason AS "missedReason",
           g.proof_kind, g.proof_label, g.proof_accept,
           p.file_name, p.mime_type, p.text_value, p.updated_at,
           COALESCE((SELECT json_agg(json_build_object('id', s.id, 'title', s.title, 'done', s.done) ORDER BY s.id)
                     FROM steps s WHERE s.goal_id = g.id), '[]'::json) AS steps
    FROM goals g LEFT JOIN proofs p ON p.goal_id = g.id
    ORDER BY g.id
  `);
  return rows.map(({ proof_kind, proof_label, proof_accept, file_name, mime_type, text_value, updated_at, ...goal }) => {
    const proof = proof_kind && {
      kind: proof_kind,
      label: proof_label,
      accept: proof_accept ? proof_accept.split(',') : [],
      provided: Boolean(updated_at),
      fileName: file_name,
      type: mime_type,
      text: text_value,
      version: updated_at ? updated_at.getTime() : null,
    };
    const units = goal.steps.length + (proof ? 1 : 0);
    const done = goal.steps.filter((step) => step.done).length + (proof?.provided ? 1 : 0);
    return {
      ...goal,
      proof,
      progress: units ? Math.floor(100 * done / units) : 0,
      status: goal.completedOn ? 'achieved' : goal.missedReason || today > END ? 'missed' : 'active',
    };
  });
}

const hasProof = async (db, goal) => !goal.proof_kind
  || (await db.query('SELECT 1 FROM proofs WHERE goal_id = $1', [goal.id])).rowCount > 0;

export function createApp(pool, { staticPath, now = () => new Date(), password = process.env.APP_PASSWORD } = {}) {
  const app = express();
  const auth = createAuth(password);
  app.disable('x-powered-by');
  // Hosted copies sit behind an HTTPS proxy and are protected by the password instead of the localhost check.
  if (auth) app.set('trust proxy', true);
  app.use('/api', (req, res, next) => {
    if (!auth && !localHosts.has(req.hostname)) return next(new RequestError(403, 'Use the local app address.'));
    if (req.method === 'POST' && !req.is('application/json')) {
      return next(new RequestError(415, 'Requests must use JSON.'));
    }
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', express.json({ limit: '128kb' }));
  app.use('/api', (req, res, next) => {
    res.locals.today = localDate(now());
    next();
  });

  const setSession = (req, res, value, maxAge) => res.append('Set-Cookie', [
    `${SESSION_COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`,
    ...(req.secure ? ['Secure'] : []),
  ].join('; '));

  app.post('/api/session', async (req, res) => {
    if (!auth) return res.json({ ok: true });
    if (!auth.checkPassword(req.body?.password)) {
      // Slow down repeated guesses.
      await new Promise((resolve) => setTimeout(resolve, 1000));
      throw new RequestError(401, 'That password is not correct.');
    }
    setSession(req, res, auth.issue(now()), SESSION_DAYS * 24 * 60 * 60);
    res.json({ ok: true });
  });

  app.post('/api/session/logout', (req, res) => {
    setSession(req, res, '', 0);
    res.json({ ok: true });
  });

  app.use('/api', (req, _res, next) => {
    if (auth && !auth.isValid(readCookie(req, SESSION_COOKIE), now())) {
      return next(new RequestError(401, 'Sign in to open your goals.'));
    }
    next();
  });

  const snapshot = async (res, status = 200) => {
    const { today } = res.locals;
    res.status(status).json({ today, auth: Boolean(auth), goals: await listGoals(pool, today) });
  };

  app.get('/api/goals', async (_req, res) => snapshot(res));

  app.post('/api/goals', async (req, res) => {
    if (res.locals.today > END) throw new RequestError(409, 'The 2027 goal list is closed.');
    const title = requiredText(req.body?.title, 120, 'Goal name');
    // Keep the legacy database column intact; it no longer affects how goals are displayed.
    await pool.query('INSERT INTO goals (title, quarter) VALUES ($1, 1)', [title]);
    await snapshot(res, 201);
  });

  function changeGoal(action) {
    return async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id < 1 || id > 2147483647) {
        throw new RequestError(400, 'Invalid goal ID.');
      }
      await inTransaction(pool, async (db) => {
        const { rows: [goal] } = await db.query('SELECT * FROM goals WHERE id = $1 FOR UPDATE', [id]);
        if (!goal) throw new RequestError(404, 'Goal not found.');
        await action(db, goal, req.body, res.locals.today, req);
      });
      await snapshot(res);
    };
  }

  function requireOpen(goal) {
    if (goal.completed_on || goal.missed_reason) {
      throw new RequestError(409, 'Reopen this goal before making changes.');
    }
  }

  app.post('/api/goals/:id/steps', changeGoal(async (db, goal, body, today) => {
    requireOpen(goal);
    if (today > END) throw new RequestError(409, 'You cannot add steps after 2027.');
    const title = requiredText(body?.title, 160, 'Step name');
    await db.query('INSERT INTO steps (goal_id, title) VALUES ($1, $2)', [goal.id, title]);
  }));

  app.post('/api/goals/:id/steps/:stepId/delete', changeGoal(async (db, goal, _body, today, req) => {
    requireOpen(goal);
    if (today > END) throw new RequestError(409, 'You cannot change steps after 2027.');
    const stepId = Number(req.params.stepId);
    const { rowCount } = Number.isInteger(stepId) && stepId > 0 && stepId <= 2147483647
      ? await db.query('DELETE FROM steps WHERE id = $1 AND goal_id = $2', [stepId, goal.id])
      : { rowCount: 0 };
    if (!rowCount) throw new RequestError(404, 'Step not found for this goal.');
  }));

  app.post('/api/goals/:id/progress', changeGoal(async (db, goal, body, today) => {
    requireOpen(goal);
    const doneIds = body?.doneIds;
    if (!Array.isArray(doneIds) || !doneIds.every(Number.isInteger) || new Set(doneIds).size !== doneIds.length) {
      throw new RequestError(400, 'Provide a list of unique completed step IDs.');
    }
    const { rows } = await db.query('SELECT id FROM steps WHERE goal_id = $1', [goal.id]);
    const stepIds = new Set(rows.map(({ id }) => id));
    if (!stepIds.size || doneIds.some((id) => !stepIds.has(id))) {
      throw new RequestError(400, 'Select steps belonging to this goal.');
    }
    const proofReady = await hasProof(db, goal);
    const complete = today >= START && doneIds.length === stepIds.size && proofReady;
    if (today > END && !complete) {
      throw new RequestError(409, proofReady
        ? 'After 2027, only completed goals can be recorded.'
        : `Add the ${goal.proof_label.toLowerCase()} before recording this goal.`);
    }
    const date = body?.completedOn ?? (today <= END ? today : null);
    if (complete && (!isYearDate(date) || date > today)) {
      throw new RequestError(400, 'Enter the actual completion date within 2027, not a future date.');
    }
    await db.query('UPDATE steps SET done = (id = ANY($2::integer[])) WHERE goal_id = $1', [goal.id, doneIds]);
    await db.query('UPDATE goals SET completed_on = $2 WHERE id = $1', [goal.id, complete ? date : null]);
  }));

  async function saveProof(db, goal, today, values) {
    requireOpen(goal);
    if (today < START) throw new RequestError(409, 'Proof can be added from January 1, 2027.');
    await db.query(
      `INSERT INTO proofs (goal_id, file_name, mime_type, data, text_value, updated_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (goal_id) DO UPDATE SET file_name = EXCLUDED.file_name, mime_type = EXCLUDED.mime_type,
         data = EXCLUDED.data, text_value = EXCLUDED.text_value, updated_at = now()`,
      [goal.id, values.fileName ?? null, values.type ?? null, values.data ?? null, values.text ?? null],
    );
    if (today <= END) {
      // Proof can be the last missing piece when every step was already saved.
      await db.query(
        `UPDATE goals SET completed_on = $2 WHERE id = $1
           AND EXISTS (SELECT 1 FROM steps WHERE goal_id = $1)
           AND NOT EXISTS (SELECT 1 FROM steps WHERE goal_id = $1 AND NOT done)`,
        [goal.id, today],
      );
    }
  }

  app.put('/api/goals/:id/proof', express.raw({ type: () => true, limit: `${MAX_PROOF_MB}mb` }),
    changeGoal(async (db, goal, body, today, req) => {
      if (goal.proof_kind !== 'file') throw new RequestError(400, 'This goal does not take a file.');
      const type = req.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (!acceptedTypes(goal.proof_accept.split(',')).includes(type)) {
        throw new RequestError(415, 'This file type is not accepted for this goal.');
      }
      if (!Buffer.isBuffer(body) || !body.length) throw new RequestError(400, 'Choose a file to upload.');
      let fileName = 'proof';
      try { fileName = decodeURIComponent(req.get('x-file-name') ?? '').trim().slice(0, 200) || fileName; } catch { /* keep default */ }
      await saveProof(db, goal, today, { fileName, type, data: body });
    }));

  app.post('/api/goals/:id/proof', changeGoal(async (db, goal, body, today) => {
    if (goal.proof_kind !== 'text') throw new RequestError(400, 'This goal takes a file, not text.');
    const text = requiredText(body?.text, 200, goal.proof_label);
    await saveProof(db, goal, today, { text });
  }));

  app.get('/api/goals/:id/proof', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) throw new RequestError(400, 'Invalid goal ID.');
    const { rows: [proof] } = await pool.query(
      'SELECT file_name, mime_type, data FROM proofs WHERE goal_id = $1 AND data IS NOT NULL', [id],
    );
    if (!proof) throw new RequestError(404, 'No file has been uploaded for this goal.');
    res.set({
      'Content-Type': proof.mime_type,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(proof.file_name)}`,
      'X-Content-Type-Options': 'nosniff',
    }).send(proof.data);
  });

  app.post('/api/goals/:id/missed', changeGoal(async (db, goal, body, today) => {
    requireOpen(goal);
    if (today < START) throw new RequestError(409, 'The goal year has not started yet.');
    const reason = requiredText(body?.reason, 500, 'Reason');
    await db.query('UPDATE goals SET missed_reason = $2 WHERE id = $1', [goal.id, reason]);
  }));

  app.post('/api/goals/:id/reopen', changeGoal(async (db, goal) => {
    if (!goal.completed_on && !goal.missed_reason) throw new RequestError(409, 'This goal is not closed.');
    if (goal.completed_on) {
      await db.query('UPDATE steps SET done = false WHERE goal_id = $1 AND id = (SELECT max(id) FROM steps WHERE goal_id = $1)', [goal.id]);
    }
    await db.query('UPDATE goals SET completed_on = NULL, missed_reason = NULL WHERE id = $1', [goal.id]);
  }));

  app.use('/api', (_req, _res, next) => next(new RequestError(404, 'API route not found.')));
  if (staticPath) app.use(express.static(staticPath));

  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: `Files must be ${MAX_PROOF_MB} MB or smaller.` });
    console.error(error);
    res.status(500).json({ error: 'Unable to save or load your goals. See the server log for details.' });
  });

  return app;
}
