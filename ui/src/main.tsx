import { render } from 'preact';
import '@fontsource-variable/archivo/standard.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './theme.css';
import './app.css';
import './workspace.css';
import './refinements.css';
import './release.css';
import { App } from './components/App';

render(<App />, document.getElementById('app')!);
