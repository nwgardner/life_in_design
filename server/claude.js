// Calls the Claude Messages API with streaming, passing each piece of text to onText as it arrives.
// Resolves to { text, stop }: stop is the model's stop reason ('end_turn', 'max_tokens', …). A stream that ends
// before the model says it is finished is an error (with the partial text attached), never a short reply.
'use strict';

function createClaude({ apiKey, model, baseUrl = 'https://api.anthropic.com', fetchImpl = fetch, idleMs = 60000 }) {
  return async function ask({ guide, context, messages, maxTokens, onText }) {
    if (!apiKey) throw Object.assign(new Error('MAIA is not connected yet: add ANTHROPIC_API_KEY in Render → Environment.'), { status: 503 });
    // Nothing from Claude for idleMs (before the reply starts, or between pieces of it) ends the call with a clear error.
    const ctrl = new AbortController();
    let idle;
    const touch = () => { clearTimeout(idle); idle = setTimeout(() => ctrl.abort(), idleMs); };
    const stalled = () => Object.assign(new Error('MAIA took too long to answer. Try again.'), { status: 504, partial: text });
    let text = '';
    touch();
    try {
      let res;
      try {
        res = await fetchImpl(baseUrl.replace(/\/+$/, '') + '/v1/messages', {
          method: 'POST',
          signal: ctrl.signal,
          headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
          body: JSON.stringify({
            model,
            max_tokens: maxTokens,
            stream: true,
            system: [
              { type: 'text', text: guide, cache_control: { type: 'ephemeral' } },
              { type: 'text', text: context }
            ],
            messages
          })
        });
      } catch (e) {
        if (ctrl.signal.aborted) throw stalled();
        throw Object.assign(new Error('MAIA could not be reached just now. Try again.'), { status: 503 });
      }
      if (!res.ok) {
        let detail = '';
        try { const j = await res.json(); detail = (j.error && j.error.message) || ''; } catch (e) { /* not JSON */ }
        if (res.status === 429 || res.status === 529) throw Object.assign(new Error('MAIA is busy right now. Try again in a minute.'), { status: 503 });
        if (res.status === 401) throw Object.assign(new Error('MAIA could not sign in to Claude: check ANTHROPIC_API_KEY in Render → Environment.'), { status: 503 });
        throw Object.assign(new Error('MAIA could not answer' + (detail ? ': ' + detail : '.')), { status: 502 });
      }

      let buf = '';
      let stop = '';
      let finished = false;
      const decoder = new TextDecoder();
      const handle = (block) => {
        const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
        if (!data) return;
        let ev;
        try { ev = JSON.parse(data); } catch (e) { return; }
        if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') {
          text += ev.delta.text;
          if (onText) onText(ev.delta.text, text);
        } else if (ev.type === 'message_delta' && ev.delta && ev.delta.stop_reason) {
          stop = ev.delta.stop_reason;
        } else if (ev.type === 'message_stop') {
          finished = true;
        } else if (ev.type === 'error') {
          const overloaded = ev.error && /overloaded/i.test(ev.error.type || '');
          throw Object.assign(new Error(overloaded ? 'MAIA is busy right now. Try again in a minute.' : 'MAIA stopped partway. Try again.'), { status: 503, partial: text });
        }
      };
      try {
        for await (const chunk of res.body) {
          touch();
          buf += decoder.decode(chunk, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 2); }
        }
      } catch (e) {
        if (e.status) throw e;
        if (ctrl.signal.aborted) throw stalled();
        throw Object.assign(new Error('MAIA was cut off partway. Try again.'), { status: 503, partial: text });
      }
      if (buf.trim()) handle(buf);
      if (!finished) throw Object.assign(new Error('MAIA was cut off partway. Try again.'), { status: 503, partial: text });
      return { text: text.trim(), raw: text, stop: stop || 'end_turn' };
    } finally {
      clearTimeout(idle);
    }
  };
}

module.exports = { createClaude };
