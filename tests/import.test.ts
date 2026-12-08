// Importing teacher questions from pasted text or files (src/client/importQuestions.ts).
import { describe, expect, it } from 'vitest';
import { AI_PROMPT, checkQuestion, parseQuestions } from '../src/client/importQuestions';
import { richText } from '../src/client/richText';
import { MAX_GAME_QUESTIONS, SetLibrary, exportSet } from '../src/client/questionSets';
import { cleanMultiline, parseClientMsg } from '../src/server/net/validate';

const D = { subject: 'My questions', difficulty: 2 as const };

describe('importing questions from text', () => {
  it('reads the format the ChatGPT prompt asks for', () => {
    const r = parseQuestions(
      `1. What is 7 × 8?
A) 54
B) 56
C) 64
D) 48
Answer: B

2. What is the capital of France?
Answer: Paris; paris city
Subject: Geography
Difficulty: easy`,
      D,
    );
    expect(r.problems).toEqual([]);
    expect(r.questions).toEqual([
      { type: 'mcq', prompt: 'What is 7 × 8?', choices: ['54', '56', '64', '48'], answerIndex: 1, subject: 'My questions', difficulty: 2 },
      { type: 'short', prompt: 'What is the capital of France?', accepted: ['Paris', 'paris city'], subject: 'Geography', difficulty: 1 },
    ]);
  });

  it('copes with the ways chat answers usually look', () => {
    const r = parseQuestions(
      `Here is your quiz!

\`\`\`
## Science

**Q1. Which gas do plants take in?**

a) Oxygen
b) Carbon dioxide
c) Nitrogen

**Answer:** b) Carbon dioxide
Explanation: plants use it for photosynthesis.

---

Question 2: What is H2O
called?
- Salt
- **Water**
- Air

3) Which planet is closest to the Sun?
- [ ] Venus
- [x] Mercury
- [ ] Mars
\`\`\``,
      D,
    );
    expect(r.problems).toEqual([]);
    expect(r.questions.map((q) => [q.prompt, q.type === 'mcq' ? q.choices![q.answerIndex!] : '', q.subject])).toEqual([
      ['Which gas do plants take in?', 'Carbon dioxide', 'Science'],
      ['What is H2O called?', 'Water', 'Science'],
      ['Which planet is closest to the Sun?', 'Mercury', 'Science'],
    ]);
  });

  it('accepts the answer as a letter, the choice text, or a mark on the choice', () => {
    const r = parseQuestions(
      `1. Two plus two?
A. 3
B. 4
Answer: 4

2. Biggest ocean?
A) Atlantic
B) Pacific ✓

3. Opposite of hot?
(A) Warm
(B) Cold
Correct answer: (B)`,
      D,
    );
    expect(r.problems).toEqual([]);
    expect(r.questions.map((q) => q.answerIndex)).toEqual([1, 1, 1]);
  });

  it('skips chatter around the quiz instead of calling it a broken question', () => {
    const r = parseQuestions(
      `Sure! Here is your quiz.

1. Two plus two?
A) 3
B) 4
Answer: B

Good luck!`,
      D,
    );
    expect(r.problems).toEqual([]);
    expect(r.questions).toHaveLength(1);
  });

  it('says which questions it could not use and why, and keeps the rest', () => {
    const r = parseQuestions(
      `1. No answer here?
A) one
B) two

2. Fine?
A) yes
B) no
Answer: A`,
      D,
    );
    expect(r.questions).toHaveLength(1);
    expect(r.problems).toEqual(['Question 1 ("No answer here?"): no right answer marked (add a line like "Answer: B")']);
  });
});

describe('importing questions from JSON', () => {
  it('reads common shapes: our own, and typical generated quizzes', () => {
    const r = parseQuestions(
      JSON.stringify({
        subject: 'History',
        questions: [
          { type: 'mcq', prompt: 'Year of the Battle of Hastings?', choices: ['1066', '1215'], answerIndex: 0, difficulty: 3 },
          { question: 'Who was the first Roman emperor?', options: ['Julius Caesar', 'Augustus', 'Nero'], answer: 'Augustus' },
          { question: 'Which is a prime?', options: { A: '4', B: '7' }, correct: 'B', difficulty: 'easy' },
          { question: 'Pick the mammal', answers: [{ text: 'Shark' }, { text: 'Whale', correct: true }] },
          { question: 'Square root of 81?', answer: 9 },
        ],
      }),
      D,
    );
    expect(r.problems).toEqual([]);
    expect(r.questions).toEqual([
      { type: 'mcq', prompt: 'Year of the Battle of Hastings?', choices: ['1066', '1215'], answerIndex: 0, subject: 'History', difficulty: 3 },
      { type: 'mcq', prompt: 'Who was the first Roman emperor?', choices: ['Julius Caesar', 'Augustus', 'Nero'], answerIndex: 1, subject: 'History', difficulty: 2 },
      { type: 'mcq', prompt: 'Which is a prime?', choices: ['4', '7'], answerIndex: 1, subject: 'History', difficulty: 1 },
      { type: 'mcq', prompt: 'Pick the mammal', choices: ['Shark', 'Whale'], answerIndex: 1, subject: 'History', difficulty: 2 },
      { type: 'short', prompt: 'Square root of 81?', accepted: ['9'], subject: 'History', difficulty: 2 },
    ]);
  });

  it('reports JSON that does not parse instead of guessing', () => {
    const r = parseQuestions('[{"question": "oops",}', D);
    expect(r.questions).toEqual([]);
    expect(r.problems[0]).toMatch(/does not parse/);
  });

  it('refuses an answer index that points past the choices', () => {
    const r = parseQuestions(JSON.stringify([{ question: 'Q?', choices: ['a', 'b'], answerIndex: 5 }]), D);
    expect(r.questions).toEqual([]);
    expect(r.problems[0]).toMatch(/no right answer/);
  });
});

describe('imported questions and the server', () => {
  it('every imported question is a message the server accepts', () => {
    const r = parseQuestions(
      `1. What is 7 × 8?
A) 54
B) 56
Answer: B

2. Capital of Spain?
Answer: Madrid`,
      D,
    );
    for (const q of r.questions) expect(parseClientMsg(JSON.stringify({ t: 'teach_add_q', q }))).not.toBeNull();
  });

  it('the ChatGPT prompt’s own example imports', () => {
    const example = AI_PROMPT.split('\n').filter((l) => /^(\d\.|[A-D]\)|Answer:)/.test(l)).join('\n');
    const r = parseQuestions(example, D);
    expect(r.questions).toHaveLength(2);
    expect(r.problems).toEqual([]);
  });
});

describe('question sets kept in the browser', () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };
  const q = (prompt: string) => ({ type: 'short' as const, prompt, accepted: ['x'], subject: 'S', difficulty: 2 as const });

  it('saves, renames, edits and deletes sets, and keeps names unique', () => {
    const lib = new SetLibrary(memory());
    const a = lib.create('Forces', [q('a1'), q('a2')]);
    const b = lib.create('forces', [q('b1')]);
    expect(b.name).toBe('forces (2)');
    lib.update(a.id, { name: 'Year 9 forces' });
    lib.addTo('Year 9 forces', [q('a3')]);
    expect(lib.get(a.id)).toMatchObject({ name: 'Year 9 forces' });
    expect(lib.get(a.id)!.questions.map((x) => x.prompt)).toEqual(['a1', 'a2', 'a3']);
    lib.remove(b.id);
    expect(lib.all().map((s) => s.name)).toEqual(['Year 9 forces']);
  });

  it('gives a game the questions of the ticked sets, up to the game limit', () => {
    const lib = new SetLibrary(memory());
    const a = lib.create('A', [q('a1')]);
    const big = lib.create('Big', Array.from({ length: MAX_GAME_QUESTIONS + 5 }, (_, i) => q(`b${i}`)));
    lib.create('Not ticked', [q('c1')]);
    const r = lib.questionsFor({ fun: false, sets: [a.id, big.id] });
    expect(r.questions).toHaveLength(MAX_GAME_QUESTIONS);
    expect(r.questions[0].prompt).toBe('a1');
    expect(r.cut).toBe(6);
  });

  it('remembers which sets each game uses; a new game starts with the Fun quiz', () => {
    const lib = new SetLibrary(memory());
    expect(lib.choice('ABCDE')).toEqual({ fun: true, sets: [] });
    lib.setChoice('ABCDE', { fun: false, sets: ['s1'] });
    expect(lib.choice('ABCDE')).toEqual({ fun: false, sets: ['s1'] });
    expect(lib.choice('VWXYZ')).toEqual({ fun: true, sets: [] });
  });

  it('an exported set imports back unchanged', () => {
    const lib = new SetLibrary(memory());
    const set = lib.create('Trip', [
      { type: 'mcq', prompt: 'Two plus two?', choices: ['3', '4'], answerIndex: 1, subject: 'Maths', difficulty: 1 },
      q('short one'),
    ]);
    expect(parseQuestions(exportSet(set), D)).toEqual({ questions: set.questions, problems: [] });
  });

  it('survives broken saved data', () => {
    const store = memory();
    store.setItem('batlhoot-question-sets', '{not json');
    expect(new SetLibrary(store).all()).toEqual([]);
  });
});

describe('questions with code', () => {
  it('keeps a ``` block inside a pasted question, indentation and all', () => {
    const r = parseQuestions(
      [
        '1. What does this print?',
        '```python',
        'for i in range(3):',
        '    print(i)',
        '```',
        'A) 0 1 2',
        'B) 1 2 3',
        'Answer: A',
        '',
        '2. What is `len("abc")`?',
        'Answer: 3',
      ].join('\n'),
      D,
    );
    expect(r.problems).toEqual([]);
    expect(r.questions[0].prompt).toBe('What does this print?\n```python\nfor i in range(3):\n    print(i)\n```');
    expect(r.questions[0].answerIndex).toBe(0);
    expect(r.questions[1]).toMatchObject({ prompt: 'What is `len("abc")`?', accepted: ['3'] });
  });

  it('does not mistake a code block for a wrapper around the quiz', () => {
    const r = parseQuestions('```\nx = 1\n```\nWhat is x now?\nA) 1\nB) 2\nAnswer: A', D);
    expect(r.questions[0].prompt).toContain('x = 1');
  });

  it('still unwraps a whole quiz a chat put in a ```markdown block', () => {
    const r = parseQuestions('Here you go:\n```markdown\n1. Two plus two?\nA) 3\nB) 4\nAnswer: B\n```\nEnjoy!', D);
    expect(r.questions).toHaveLength(1);
  });

  it('keeps line breaks in JSON prompts', () => {
    const r = parseQuestions(JSON.stringify([{ question: 'Output?\n```js\nconsole.log(1 + 1)\n```', options: ['2', '11'], answer: '2' }]), D);
    expect(r.questions[0].prompt).toBe('Output?\n```js\nconsole.log(1 + 1)\n```');
  });

  it('refuses two identical choices, like the server does', () => {
    expect(checkQuestion({ type: 'mcq', prompt: 'Pick one', choices: ['a', 'A'], answerIndex: 0, subject: 'S', difficulty: 1 })).toBe('Two choices are the same');
  });

  it('shows code as code and never lets a question inject HTML', () => {
    const html = richText('Run:\n```js\nif (a < b) alert("<b>")\n```\nThen `x<y`?');
    expect(html).toBe('<span>Run:</span><pre class="code"><code>if (a &#60; b) alert(&#34;&#60;b&#62;&#34;)</code></pre><span>Then <code>x&#60;y</code>?</span>');
    expect(richText('<img src=x onerror=alert(1)>')).not.toContain('<img');
    expect(richText('a ``` b')).toBe('<span>a ``` b</span>'); // an unclosed fence is text
  });

  it('the server keeps line breaks and indentation in a teacher question', () => {
    const q = { type: 'mcq', prompt: 'What prints?\r\n```\r\nif x:\r\n\tprint(1)\r\n```', choices: ['1', '2'], answerIndex: 0, subject: 'CS', difficulty: 2 };
    const msg = parseClientMsg(JSON.stringify({ t: 'teach_add_q', q }));
    expect(msg && msg.t === 'teach_add_q' && msg.q.prompt).toBe('What prints?\n```\nif x:\n    print(1)\n```');
    expect(cleanMultiline('a\u0007b\n\n\n\nc', 100)).toBe('a b\n\nc');
  });
});

describe('Markdown bold and operators', () => {
  it('removes bold in pairs but keeps a lone ** (Python power)', () => {
    const r = parseQuestions('1. What is 2 ** 3 in **Python**?\nA) 6\nB) 8\nAnswer: B', D);
    expect(r.questions[0].prompt).toBe('What is 2 ** 3 in Python?');
  });
});
