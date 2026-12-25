import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators:false,
  compress:true,
  assetPrefix:process.env.STATIC_CDN_ORIGIN||undefined,
  images:{formats:['image/avif','image/webp']},
  async headers(){
    return [{source:'/vazirmatn-:subset.woff2',headers:[{key:'Cache-Control',value:'public, max-age=604800, stale-while-revalidate=86400'}]}];
  },
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
