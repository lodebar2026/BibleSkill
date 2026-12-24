import assert from 'node:assert/strict';
import { test } from 'node:test';
import { briefingText } from './briefing-text.js';

test('briefingText：单行值写在节名后，多行字符串原样，二级以下标题压到节下', () => {
  const text = briefingText({
    task: 'translate',
    skipped: undefined,
    tokens: 'id\ttext\n# 42:1\no1\tוַ',
    style: { text: '# 个人风格\n\n## 动词形态\n\n- 分词', priority: '偏好' },
    disputes: { enabled: false, note: '不处理' },
    paragraphStarts: ['42:1 节首（新段）', '42:6 节首（新段）'],
  });
  assert.equal(text, [
    '## task: translate',
    '',
    '## tokens\nid\ttext\n# 42:1\no1\tוַ',
    '',
    '## style\n### text\n# 个人风格\n\n##### 动词形态\n\n- 分词\n### priority: 偏好',
    '',
    '## disputes\nenabled: false\nnote: 不处理',
    '',
    '## paragraphStarts\n42:1 节首（新段）\n42:6 节首（新段）',
  ].join('\n'));
});

test('briefingText：clauses 写成 TSV，其余字段进「其他」并省掉空值；terms 一行一个 JSON', () => {
  const text = briefingText({
    clauses: [
      { id: '1042001a', type: 'WayX', text: 'וַיַּרְא\tיַעֲקֹב', contentTokens: 'o1,o2', paragraph: { heading: 'H' }, note: '' },
      { id: '1042001b', parentId: '1042001a', type: 'NmCl', modifies: 'יַּרְא', text: 'כִּי', contentTokens: 'o4', status: undefined },
    ],
    terms: [{ senseKey: 'H7200', lemma: 'רָאָה', history: '见×3（1:4a）' }],
  });
  assert.equal(text, [
    '## clauses',
    'id\tparentId\ttype\tmodifies\ttext\tcontentTokens\t其他',
    '1042001a\t\tWayX\t\tוַיַּרְא יַעֲקֹב\to1,o2\t{"paragraph":{"heading":"H"}}',
    '1042001b\t1042001a\tNmCl\tיַּרְא\tכִּי\to4\t',
    '',
    '## terms',
    '{"senseKey":"H7200","lemma":"רָאָה","history":"见×3（1:4a）"}',
  ].join('\n'));
});
