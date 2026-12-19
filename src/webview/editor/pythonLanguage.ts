import * as monaco from 'monaco-editor';
import {
  initialPythonState,
  tokenizePythonLine,
  type PythonTokenizerState,
} from '../../core/pythonTokenizer';

class PythonMonacoState implements monaco.languages.IState {
  constructor(readonly core: PythonTokenizerState) {}

  clone(): monaco.languages.IState {
    return new PythonMonacoState(this.core.clone());
  }

  equals(other: monaco.languages.IState): boolean {
    return other instanceof PythonMonacoState && this.core.equals(other.core);
  }
}

let registered = false;

/**
 * Replace Monaco's generic bundled Python Monarch grammar with the project's
 * Python-aware tokenizer so Python files get scopes comparable to VS Code's
 * Python extension.
 */
export function registerPythonLanguage(): void {
  if (registered) return;
  registered = true;
  monaco.languages.setTokensProvider('python', {
    getInitialState: () => new PythonMonacoState(initialPythonState()),
    tokenize: (line, state) => {
      const core = state instanceof PythonMonacoState ? state.core : initialPythonState();
      const result = tokenizePythonLine(line, core);
      return {
        tokens: result.tokens.map((token) => ({ startIndex: token.start, scopes: token.type })),
        endState: new PythonMonacoState(result.state),
      };
    },
  });
}
