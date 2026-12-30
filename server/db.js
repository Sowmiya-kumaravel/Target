const file = (label, accept) => ({ kind: 'file', label, accept });
const savings = Array.from({ length: 8 }, (_, index) => `Saved ₹${(50000 * (index + 1)).toLocaleString('en-IN')}`);

// Seed keys are stable so existing databases receive the preset steps and proof rules once.
const starterGoals = [
  [
    { title: 'Build a strong resume', steps: ['JavaScript', 'React', 'Micro frontends', 'Node.js', 'APIs', 'TypeORM', 'SQL', 'MySQL', 'MongoDB', 'PostgreSQL', 'AWS', 'Microsoft Fabric', 'Git', 'Docker', 'Postman', 'CI/CD', 'API integration', 'Debugging', 'Data structures', 'System design', 'Communication', 'Problem solving'] },
    { title: 'Get a driving licence', steps: ["Apply for learner's licence", "Pass the learner's test", 'Practise driving', 'Apply for permanent licence', 'Get the licence'], proof: file('Driving licence', 'image,pdf') },
    { title: 'Get a passport', steps: ['Document preparation', 'Passport Seva registration', 'Fresh passport application', 'Personal and family details filled', 'Address details filled', 'Application reviewed and submitted', 'Fee paid', 'Appointment booked', 'PSK visit completed', 'Police verification completed', 'Passport received'] },
    { title: 'Get health insurance', steps: ['Understand the types of health insurance', 'Decide how much coverage is needed', 'Compare insurance companies and policies', 'Decide where to purchase', 'Complete the application', 'Review the policy', 'Understand how the insurance works', 'Get the insurance'] },
    { title: 'Get a full-body checkup', steps: ['Book the full-body checkup', 'Complete the checkup'], proof: file('Checkup result certificate', 'image,pdf') },
    { title: 'Start financial planning', steps: ['Analyse how to execute the financial plan', 'Submit the plan'], proof: file('Financial plan', 'pdf,image') },
  ],
  [
    { title: 'Improve English fluency', steps: ['Speak English fluently'] },
    { title: 'Work toward a fitness goal', steps: ['Reach below 65 kg', 'Body recomposition'] },
    { title: 'Visit the dentist', steps: ['Book the dentist appointment', 'Visit the dentist'] },
    { title: 'Get eyeglasses', steps: ['Get computer glasses'] },
    { title: 'Get life insurance', steps: ['Learn the types of life insurance', 'Understand how life insurance works', 'Choose the type of insurance needed', 'Compare insurance companies', 'Apply online', 'Complete medical verification', 'Pay the premium', 'Receive the policy', 'Maintain the policy'] },
    { title: 'Get a credit card', steps: ['Identify the right credit card', 'Apply', 'Complete verification', 'Receive the credit card'] },
  ],
  [
    { title: 'Receive a ₹15 LPA job offer', steps: ['Receive the ₹15 LPA offer'], proof: file('Offer letter', 'pdf,image') },
    { title: 'Switch jobs', steps: ['Join the new company'], proof: file('New job offer letter', 'pdf,image') },
    { title: 'Build a desktop setup', steps: ['Build the desktop setup'], proof: file('Photo of the desktop setup', 'image') },
    { title: 'Set up a monitor', steps: ['Buy a monitor', 'Set up the monitor'] },
    { title: 'Get a hair makeover', steps: ['Get the hair makeover'], proof: file('Photo or video of the new hairstyle', 'image,video') },
    { title: 'Learn draping and makeup', steps: ['Learn draping and makeup'] },
  ],
  [
    { title: 'Save ₹4 lakh', steps: savings },
    { title: 'Go mountain trekking', steps: ['Complete a mountain trek'] },
    { title: 'Visit Wonderla for the rides and games', steps: ['Visit Wonderla'] },
    { title: 'Take a trip somewhere new', steps: ['Take the trip'] },
    { title: 'Run a marathon', steps: ['Run the marathon'], proof: file('Marathon photo', 'image') },
    { title: 'Read one whole book', steps: ['Finish reading the book'], proof: { kind: 'text', label: 'Book name' } },
  ],
];

export async function inTransaction(pool, run) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function initialize(pool) {
  await inTransaction(pool, async (db) => {
    // Serialize setup when two processes start at once.
    await db.query('SELECT pg_advisory_xact_lock(2027)');
    await db.query(`
      CREATE TABLE IF NOT EXISTS goals (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        seed_key text UNIQUE,
        title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
        quarter integer NOT NULL CHECK (quarter BETWEEN 1 AND 4),
        completed_on date CHECK (completed_on BETWEEN DATE '2027-01-01' AND DATE '2027-12-31'),
        missed_reason text CHECK (char_length(missed_reason) BETWEEN 1 AND 500),
        CHECK (completed_on IS NULL OR missed_reason IS NULL)
      );
      CREATE TABLE IF NOT EXISTS steps (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        goal_id integer NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
        title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
        done boolean NOT NULL DEFAULT false
      );
      CREATE INDEX IF NOT EXISTS steps_goal_id_idx ON steps(goal_id);
    `);

    await db.query(`
      ALTER TABLE goals
        ADD COLUMN IF NOT EXISTS proof_kind text CHECK (proof_kind IN ('file', 'text')),
        ADD COLUMN IF NOT EXISTS proof_label text,
        ADD COLUMN IF NOT EXISTS proof_accept text,
        ADD COLUMN IF NOT EXISTS steps_seeded boolean NOT NULL DEFAULT false;
      CREATE TABLE IF NOT EXISTS proofs (
        goal_id integer PRIMARY KEY REFERENCES goals(id) ON DELETE CASCADE,
        file_name text,
        mime_type text,
        data bytea,
        text_value text CHECK (char_length(text_value) BETWEEN 1 AND 200),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CHECK ((data IS NULL) <> (text_value IS NULL))
      );
    `);

    for (const [quarterIndex, goals] of starterGoals.entries()) {
      for (const [index, { title, steps, proof }] of goals.entries()) {
        const { rows: [goal] } = await db.query(
          `INSERT INTO goals (seed_key, title, quarter, proof_kind, proof_label, proof_accept)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (seed_key) DO UPDATE SET proof_kind = EXCLUDED.proof_kind,
             proof_label = EXCLUDED.proof_label, proof_accept = EXCLUDED.proof_accept
           RETURNING id, steps_seeded`,
          [`${quarterIndex + 1}-${index + 1}`, title, quarterIndex + 1, proof?.kind ?? null, proof?.label ?? null, proof?.accept ?? null],
        );
        if (!goal.steps_seeded) {
          for (const step of steps) {
            await db.query('INSERT INTO steps (goal_id, title) VALUES ($1, $2)', [goal.id, step]);
          }
          await db.query('UPDATE goals SET steps_seeded = true WHERE id = $1', [goal.id]);
        }
      }
    }
  });
}
