import type { AppProps } from 'next/app';
import { InPageDialogHost } from '../components/InPageDialogHost';
import '../styles/globals.css';

const App = ({ Component, pageProps }: AppProps) => {
  return (
    <>
      <Component {...pageProps} />
      <InPageDialogHost />
    </>
  );
};
export default App;
