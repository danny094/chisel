// SPDX-License-Identifier: AGPL-3.0-or-later
// Mode is a view of the existing cage, never a change to project data.
// "Free in space" alone is also an option on old surface masks.
export const freeMesh = m => !!(m?.space && m.grouped);
export const workspace = (m, preparing) => m ? (freeMesh(m) ? 'edit' : 'retopo')
  : preparing === 'edit' ? 'edit' : 'retopo';

export function editTarget(list, activeId, requested) {
  const current = list.find(m => m.id === activeId);
  const mode = requested || (current ? workspace(current) : 'edit');
  if (current && workspace(current) === mode) return {mode, id:current.id};
  const candidates = list.filter(m => workspace(m) === mode);
  return {mode, id:candidates.length === 1 ? candidates[0].id : null};
}

export function changingGeometry(state) {
  const c = state.creating;
  return !!(state.modal || state.objModal || state.drag || state.knife || state.modPreview ||
    state.joinPending || state.starterPending || c?.saving || c?.pts?.length || c?.rings?.length);
}
