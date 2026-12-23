// RFC 9728 and RFC 8414 discovery routes must sit at the host root.
// MCP clients fetch them before they have a token.
import { type LoaderFunctionArgs } from 'react-router';
import { isMcpEnabled, issuer, MCP_SCOPES, resourceUrl } from '../lib/mcp-config.server';

// Publicly cached responses must be identical for everyone.
const HEADERS = { 'Cache-Control': 'public, max-age=3600' };

export async function loader({ params }: LoaderFunctionArgs) {
  const path = (params['*'] ?? '').replace(/^\/+|\/+$/g, '');

  if (!isMcpEnabled()) return new Response('Not found', { status: 404 });

  if (path === 'oauth-protected-resource' || path === 'oauth-protected-resource/mcp') {
    return Response.json(
      {
        // resource must exactly match the URL the user typed.
        // Claude uses only the first authorization_servers entry.
        resource: resourceUrl(),
        authorization_servers: [issuer()],
        bearer_methods_supported: ['header'],
        // OpenAI's plugin dashboard needs scopes_supported on both documents to offer OAuth.
        // Authorize ignores requested scopes. One consent covers both.
        scopes_supported: MCP_SCOPES,
        resource_name: 'Health by Dr Brad',
        resource_documentation: 'https://drstanfield.com/pages/connector-privacy',
      },
      { headers: HEADERS },
    );
  }

  // OpenAI's plugin dashboard stops at 404 on openid-configuration, so serve RFC 8414 without OpenID claims.
  if (
    path === 'oauth-authorization-server' ||
    path === 'oauth-authorization-server/mcp' ||
    path === 'openid-configuration'
  ) {
    return Response.json(
      {
        issuer: issuer(),
        authorization_endpoint: `${issuer()}/mcp/authorize`,
        token_endpoint: `${issuer()}/mcp/token`,
        registration_endpoint: `${issuer()}/mcp/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        scopes_supported: MCP_SCOPES,
        // Advertise both "none" and CIMD, or Claude silently falls back to DCR.
        // "none" keeps DCR working for clients without CIMD.
        token_endpoint_auth_methods_supported: ['none'],
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
      },
      { headers: HEADERS },
    );
  }

  return new Response('Not found', { status: 404 });
}
