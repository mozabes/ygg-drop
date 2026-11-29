import { createRoot } from 'react-dom/client';
import { App } from './ui/App.js';
import '@mozabes/ygg-ui/styles';
import './ui/theme.css';
import './ui/app.css';

createRoot(document.getElementById('root')!).render(<App />);
