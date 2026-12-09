import { createRoot } from 'react-dom/client';
import '@mozabes/ygg-ui/styles';
import '../src/ui/theme.css';
import '@fontsource-variable/unbounded';
import './docs.css';
import { Docs } from './Docs';

createRoot(document.getElementById('root')!).render(<Docs />);
