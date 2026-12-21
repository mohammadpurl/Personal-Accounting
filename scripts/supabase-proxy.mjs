// Optional Node preload for local networks that require SOCKS to reach Supabase.
// Only requests to the configured project use the system proxy.
import { Dispatcher, getGlobalDispatcher, setGlobalDispatcher, Socks5ProxyAgent } from 'undici';

const proxy = process.env.HTTPS_PROXY;
if (proxy && /^socks5?:\/\//i.test(proxy) && process.env.SUPABASE_URL) {
  const project = new URL(process.env.SUPABASE_URL).origin;
  const direct = getGlobalDispatcher();
  const tunnel = new Socks5ProxyAgent(proxy, { requestTls: { rejectUnauthorized: true } });
  class ProjectDispatcher extends Dispatcher {
    dispatch(options, handler) {
      const target = new URL(options.origin).origin === project ? tunnel : direct;
      return target.dispatch(options, handler);
    }
  }
  setGlobalDispatcher(new ProjectDispatcher());
}
