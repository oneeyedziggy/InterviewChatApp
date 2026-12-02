import type { ComponentType } from 'react';
import { InPageDialogHost } from '../components/InPageDialogHost';
import '../styles/globals.css';

const App = ({ Component, pageProps }: {
  Component: ComponentType<Record<string, unknown>>;
  pageProps: Record<string, unknown>;
}) => {
  return (
    <>
      <Component {...pageProps} />
      <InPageDialogHost />
    </>
  );
};
export default App;
