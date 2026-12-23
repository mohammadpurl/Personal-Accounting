import { request, Socks5ProxyAgent, fetch as privateFetch } from 'undici';

let agent: Socks5ProxyAgent | undefined;
function dispatcher(){
  const proxy = process.env.TELEGRAM_PROXY_URL || process.env.HTTPS_PROXY;
  if (!proxy || !/^socks5?:\/\//i.test(proxy)) return undefined;
  return agent ??= new Socks5ProxyAgent(proxy, {requestTls:{rejectUnauthorized:true}});
}

// Bypass Next.js fetch logging for authentication URLs.
export async function telegramProbe(token:string,method:string){
  const {body,statusCode}=await request('https://api.telegram.org/bot'+token+'/'+method,{
    dispatcher:dispatcher(),method:'POST',signal:AbortSignal.timeout(12000),
  });
  const data=await body.text();
  return new Response(statusCode===200?data:null,{status:statusCode});
}

// Scope the proxy to Telegram. Never forward a token-bearing URL to a redirect.
export const telegramFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin !== 'https://api.telegram.org') throw new Error('Unexpected Telegram host');
  const options = {...init, redirect:'error' as const, dispatcher:dispatcher()};
  // Avoid Next.js fetch tracing for URLs containing a bot credential.
  return await privateFetch(url,options as Parameters<typeof privateFetch>[1]) as unknown as Response;
};
