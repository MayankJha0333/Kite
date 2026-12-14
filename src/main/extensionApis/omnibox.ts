import { omniboxSuggestions, type OmniboxInputEvent, type OmniboxSuggestion } from '@shared/omnibox';
import { obj, str, type Apis, type Emit } from './types';

export interface OmniboxUpdate {
  eid: string;
  defaultDescription?: string;
  suggestions?: OmniboxSuggestion[];
}

export interface OmniboxDeps {
  emit: Emit;
  show(update: OmniboxUpdate): void;
}

export function createOmnibox(deps: OmniboxDeps) {
  const defaults = new Map<string, string>();
  const latest = new Map<string, number>();
  let seq = 0;

  const apis: Apis = {
    'omnibox.setDefaultSuggestion': {
      run: ({ eid, args }) => {
        const description = str(obj(args[0]).description);
        defaults.set(eid, description);
        deps.show({ eid, defaultDescription: description });
      },
    },
    'omnibox.suggest': {
      run: ({ eid, args }) => {
        if (args[0] === latest.get(eid)) deps.show({ eid, suggestions: omniboxSuggestions(args[1]) });
      },
    },
  };

  function input(eid: string, e: OmniboxInputEvent): { defaultDescription: string } {
    switch (e.type) {
      case 'start':
        deps.emit('omnibox.onInputStarted', [], eid);
        break;
      case 'change': {
        const id = ++seq;
        latest.set(eid, id);
        deps.emit('omnibox.onInputChanged', [e.text, id], eid);
        break;
      }
      case 'enter':
        latest.delete(eid);
        deps.emit('omnibox.onInputEntered', [e.text, e.disposition], eid);
        break;
      case 'cancel':
        latest.delete(eid);
        deps.emit('omnibox.onInputCancelled', [], eid);
        break;
    }
    return { defaultDescription: defaults.get(eid) ?? '' };
  }

  return { apis, input };
}
