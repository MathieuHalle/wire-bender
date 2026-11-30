import { describe, expect, it } from 'vitest'
import { mcpAddHttp, mcpUrl } from '../../app/utils/apiExamples'
import { returnEntry, returnPath } from '../../app/utils/boardView'
import { consentPath, requestQuery } from '../../app/utils/consent'

describe('the consent page', () => {
  const asked = {
    client_id: 'https://assistant.example/oauth/client.json',
    redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
    response_type: 'code',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    state: 'a b/c*~',
    scope: 'boards',
    resource: 'https://app.example.org/mcp'
  }

  it('keeps only the authorization request from the page\'s query', () => {
    expect(requestQuery({ ...asked, evil: 'x', state: ['first', 'second'], scope: null })).toEqual({ ...asked, state: 'first', scope: undefined })
    expect(requestQuery({})).toEqual({})
  })

  it('comes back to itself after the sign-in, with the same request', () => {
    const path = consentPath(asked)
    expect(path.startsWith('/oauth/authorize?client_id=https%3A%2F%2Fassistant.example')).toBe(true)
    expect(returnPath(returnEntry(path, 1000), 1000)).toBe(path)
    expect(Object.fromEntries(new URLSearchParams(path.split('?')[1]))).toEqual(asked)
  })

  it('the return path is the consent page only, never another address', () => {
    for (const p of ['/oauth/authorize', '/oauth/authorize?', '/oauth/authorize?x=https://evil.example', '/oauth/authorize?a=1#b', '/oauth/token?a=1', '//evil.example/oauth/authorize?a=1', '/oauth/authorize/../x?a=1', `/oauth/authorize?a=${'x'.repeat(4001)}`]) {
      expect(returnPath(returnEntry(p, 1000), 1000), p).toBeNull()
    }
  })
})

describe('Connect your AI examples', () => {
  it('the connector address is /mcp on this server', () => {
    expect(mcpUrl('https://app.wirebender.net')).toBe('https://app.wirebender.net/mcp')
    expect(mcpAddHttp('http://localhost:3000')).toBe('claude mcp add --transport http wirebender http://localhost:3000/mcp')
  })
})
