import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerText, normalizeQuestions } from './ask-user.js';

test('normalizeQuestions：三种题型，选项可写成字符串，是 / 否题不带选项', () => {
  const questions = normalizeQuestions({
    questions: [
      { question: 'παθεῖν 怎么译？', header: '译法', type: 'single', options: [{ label: '受苦', description: '一般本义' }, '受难'] },
      { question: '一并改哪些节？', type: 'multi', options: ['17:3', '26:23', '路 24:26'] },
      { question: '写进术语表吗？', type: 'yesno', options: ['x'] },
    ],
  });
  assert.deepEqual(questions[0], { question: 'παθεῖν 怎么译？', header: '译法', type: 'single', options: [{ label: '受苦', description: '一般本义' }, { label: '受难' }] });
  assert.equal(questions[1].type, 'multi');
  assert.deepEqual(questions[2], { question: '写进术语表吗？', type: 'yesno', options: [] });
  // 不写题型：有选项按单选，没有按是 / 否；JSON 字符串也认
  assert.equal(normalizeQuestions('[{"question":"a","options":["x","y"]}]')[0].type, 'single');
  assert.equal(normalizeQuestions({ questions: [{ question: 'b' }] })[0].type, 'yesno');
  assert.equal(normalizeQuestions({ questions: [{ question: 'c', multiSelect: true, options: ['x', 'y'] }] })[0].type, 'multi');
});

test('normalizeQuestions：不合格时说明哪里不对', () => {
  assert.throws(() => normalizeQuestions({ questions: [] }), /至少一个问题/);
  assert.throws(() => normalizeQuestions({ questions: [1, 2, 3, 4, 5].map((n) => ({ question: String(n) })) }), /最多问 4 个/);
  assert.throws(() => normalizeQuestions({ questions: [{ question: 'a', type: 'single', options: ['x'] }] }), /2–6 个选项/);
  assert.throws(() => normalizeQuestions({ questions: [{ question: 'a', options: ['x', 'x'] }] }), /重复/);
  assert.throws(() => normalizeQuestions({ questions: [{ options: ['x', 'y'] }] }), /缺少 question/);
  assert.throws(() => normalizeQuestions({ questions: [{ question: 'a', type: 'rank' }] }), /未知的题型/);
});

test('answerText：只写回答本身，不抄问题；几个问题按题号列，补充接在后面', () => {
  const questions = normalizeQuestions({ questions: [{ question: '怎么译？', options: ['受苦', '受难'] }, { question: '改哪些？', type: 'multi', options: ['a', 'b'] }, { question: '记下吗？' }] });
  assert.equal(answerText(questions, [{ selected: ['受难'] }, { selected: ['a', 'b'], other: 'c 也改' }, { selected: [] }], '先改 17:3'),
    '1. 受难\n2. a；b；c 也改\n3. 不答\n\n先改 17:3');
  const one = normalizeQuestions({ questions: [{ question: '写进术语表吗？' }] });
  assert.equal(answerText(one, [{ selected: ['是'] }]), '是');
  assert.equal(answerText(one, [{ selected: [] }], '先不写'), '先不写');
});
