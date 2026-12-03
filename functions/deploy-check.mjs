export default function handler(_request, context) {
  return Response.json({
    preview: context?.deploy?.context === "deploy-preview",
    unpublished: context?.deploy?.published === false,
    branchValue: process.env.EXPLORE_PRIVATE_PROBE === "explore-probe-inert",
    teamLogin: Boolean(context?.user?.id),
  }, { headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}
