// SPDX-License-Identifier: AGPL-3.0-or-later
// A single numeric transform belongs to this particular creation request.
// Never replay DOM events, destructive actions or shortcuts on another part.
import { enterNumber } from './measureinput.js';

export function starterInput() {
  let draft = null;
  return {
    key(e) {
      const key = e.key.toLowerCase();
      if (key === 'escape') { draft = null; return; }
      if (e.ctrlKey || e.metaKey || e.altKey || draft?.confirmed) return;
      if (!draft) {
        if (!e.repeat && !e.shiftKey && /^[sgr]$/.test(key)) {
          draft = {kind: {s:'scale', g:'grab', r:'rotate'}[key]};
        }
      } else if (/^[xyz]$/.test(key)) {
        draft.axis = draft.axis === key ? null : key;
        if (draft.kind === 'grab' && !draft.axis) draft.entry = draft.exact = null;
      } else if (key === 'enter') {
        // A click/drag that never reached a preview cannot be confirmed.
        if (draft.exact != null) draft.confirmed = true;
        else if (!draft.entry) draft = null;
      } else {
        enterNumber(draft, e, draft.kind !== 'grab' || !!draft.axis);
      }
    },
    take() {
      const result = draft;
      draft = null;
      return result;
    },
  };
}
