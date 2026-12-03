// Offline exploration of Netlify's documented modern Functions adapter.
// Dependency injection keeps this module independent of credentials/database.
const unavailable = () => Response.json({error:"Study service unavailable."}, {
  status:503, headers:{"Cache-Control":"no-store"},
});
const maxBody = 192 * 1024;
const recognized = ["GET", "POST", "PUT"];
export function privatePreview(context) {
  return context?.site?.name === "ecofocus-explore"
    && context?.deploy?.context === "deploy-preview"
    && context.deploy.published === false
    && typeof context?.user?.id === "string" && context.user.id.length > 0;
}
export function adapt(handler) {
  return async (request, context) => {
    if (!privatePreview(context)) return unavailable();
    if (!recognized.includes(request.method)) return new Response(null, {status:405,headers:{Allow:recognized.join(", "),"Cache-Control":"no-store"}});
    let body = null;
    if (request.body) {
      const reader = request.body.getReader();
      const parts = [];
      let size = 0;
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBody) {
          await reader.cancel();
          return new Response(null,{status:413,headers:{"Cache-Control":"no-store"}});
        }
        parts.push(value);
      }
      try { body = new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts,size)); }
      catch { return new Response(null,{status:400,headers:{"Cache-Control":"no-store"}}); }
    }
    const params = new URL(request.url).searchParams;
    if (new Set(params.keys()).size !== [...params].length) return new Response(null,{status:400,headers:{"Cache-Control":"no-store"}});
    const response = await handler({httpMethod:request.method, headers:Object.fromEntries(request.headers),
      queryStringParameters:Object.fromEntries(params),body,isBase64Encoded:false});
    return new Response(response.body ?? null,{status:response.statusCode,headers:response.headers});
  };
}
