import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderInline, renderMarkdown } from './markdown.js';

test('行内：加粗、斜体、行内代码、链接只留文字，先转义', () => {
  assert.equal(renderInline('**改动** 与 *说明*'), '<strong>改动</strong> 与 <em>说明</em>');
  assert.equal(renderInline('`a*b*c` 和 **x**'), '<code>a*b*c</code> 和 <strong>x</strong>');
  assert.equal(renderInline('<b>不放行</b> & [链接](http://x)'), '&lt;b&gt;不放行&lt;/b&gt; &amp; 链接');
  assert.equal(renderInline('snake_case_name 与 2*3*4'), 'snake_case_name 与 2*3*4');
});

test('段落保留换行，标题、分隔线', () => {
  assert.equal(renderMarkdown('第一行\n第二行\n\n## 标题\n---'), '<p>第一行<br>第二行</p><h4>标题</h4><hr>');
});

test('列表：无序、有序、嵌套、项之间空行不断开', () => {
  assert.equal(
    renderMarkdown('- **改动子句**：`1014020b`\n- 改动内容：\n  - 将 modifies 改为谓词\n  - 补充 logic\n- 待复核'),
    '<ul><li><strong>改动子句</strong>：<code>1014020b</code></li><li>改动内容：<ul><li>将 modifies 改为谓词</li><li>补充 logic</li></ul></li><li>待复核</li></ul>',
  );
  assert.equal(renderMarkdown('1. 甲\n\n2. 乙\n\n之后'), '<ol><li>甲</li><li>乙</li></ol><p>之后</p>');
  assert.equal(renderMarkdown('3. 从三开始'), '<ol start="3"><li>从三开始</li></ol>');
});

test('代码块原样转义，引用', () => {
  assert.equal(renderMarkdown('```json\n{"a": "<x>"}\n```'), '<pre><code>{&quot;a&quot;: &quot;&lt;x&gt;&quot;}</code></pre>');
  assert.equal(renderMarkdown('> 引一句\n> **强调**'), '<blockquote><p>引一句<br><strong>强调</strong></p></blockquote>');
});
