import fs from 'fs'
import path from 'path'
import emailHandler from '../../pages/api/grade/[id]/email'
import { addContactToSegment, patchContactAttribution } from '../../lib/email/resend'
import { _resetReportEmailStoreForTesting } from '../../lib/grades/emailRateLimit'
import { getRecord } from '../../lib/grades/store'

jest.mock('../../lib/grades/store', () => ({
  getRecord: jest.fn(),
}))

const submissionCreated = require('../../netlify/functions/submission-created')

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name] = value
    },
    status(code) {
      this.statusCode = code
      return this
    },
    json(payload) {
      this.body = payload
      return this
    },
  }
}

function sampleGradeRecord() {
  return {
    id: 'grade-123',
    public: false,
    flagged: false,
    grade: {
      flagged: false,
      rubricId: 'prompt-quality',
      rubricVersion: 3,
      scale: { min: 0, max: 4 },
      target: 'claude',
      overall: { score: 3, max: 4, percentage: 75, pass: true },
      summary: 'Strong prompt.',
      failureModes: [],
      criteria: [
        {
          id: 'clarity',
          name: 'Clarity',
          score: 3,
          justification: 'Specific task.',
          evidenceSpan: 'Write a summary',
          grounded: true,
        },
      ],
      rewrite: 'You are an editor. Write a summary of [TEXT].',
    },
  }
}

describe('R268 signup attribution', () => {
  const origEnv = { ...process.env }
  const origFetch = global.fetch

  beforeEach(() => {
    process.env.RESEND_API_KEY = 're_test_key'
    process.env.RESEND_SEGMENT_ID = 'seg_pws_123'
    _resetReportEmailStoreForTesting()
  })

  afterEach(() => {
    process.env = { ...origEnv }
    global.fetch = origFetch
    jest.restoreAllMocks()
  })

  describe('netlify/functions/submission-created.js', () => {
    it('creates contact, adds to segment via /contacts/:email/segments/:id, patches all 6 attribution fields when new, fires welcome event, and emits PostHog Signup Confirmed with $host', async () => {
      const calls = []
      global.fetch = jest.fn(async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null })
        if (url.endsWith('/contacts/reader%40example.com') && (opts.method === 'GET' || !opts.method)) {
          return { ok: false, status: 404, json: async () => ({}) }
        }
        if (url.endsWith('/audiences/seg_pws_123/contacts') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_1' }) }
        }
        if (url.endsWith('/contacts/reader%40example.com/segments/seg_pws_123') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_1' }) }
        }
        if (url.endsWith('/contacts/reader%40example.com') && opts.method === 'PATCH') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_1' }) }
        }
        if (url.endsWith('/events/send') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ sent: true }) }
        }
        if (url.includes('eu.i.posthog.com')) {
          return { ok: true, status: 200, json: async () => ({ status: 1 }) }
        }
        throw new Error(`Unexpected fetch: ${opts.method || 'GET'} ${url}`)
      })

      const resp = await submissionCreated.handler({
        headers: { referer: 'https://promptwritingstudio.com/claude-code-guide?utm_source=x' },
        body: JSON.stringify({
          payload: {
            form_name: 'pws-newsletter',
            data: {
              email: 'Reader@Example.com',
              source: 'footer',
              form_id: 'promptwritingstudio@footer',
              signup_page: '/claude-code-guide',
              signup_utm_source: 'newsletter',
              signup_utm_medium: 'email',
              signup_utm_campaign: 'r268',
              signup_referrer: 'google.com',
            },
          },
        }),
      })

      expect(resp.statusCode).toBe(200)
      expect(resp.body).toBe('sent')

      const segCall = calls.find(c => c.method === 'POST' && c.url.endsWith('/contacts/reader%40example.com/segments/seg_pws_123'))
      expect(segCall).toBeDefined()

      const patchCall = calls.find(c => c.method === 'PATCH' && c.url.endsWith('/contacts/reader%40example.com'))
      expect(patchCall).toBeDefined()
      expect(patchCall.body).toEqual({
        properties: {
          source_surface: 'promptwritingstudio@footer',
          signup_page: '/claude-code-guide',
          signup_utm_source: 'newsletter',
          signup_utm_medium: 'email',
          signup_utm_campaign: 'r268',
          signup_referrer: 'google.com',
        },
      })

      const welcomeCall = calls.find(c => c.url.endsWith('/events/send'))
      expect(welcomeCall).toBeDefined()

      const phCall = calls.find(c => c.url.includes('eu.i.posthog.com'))
      expect(phCall).toBeDefined()
      expect(phCall.body.event).toBe('Signup Confirmed')
      expect(phCall.body.properties.$host).toBe('promptwritingstudio.com')
      expect(phCall.body.properties.$process_person_profile).toBe(false)
      expect(phCall.body.properties.form_id).toBe('promptwritingstudio@footer')
      expect(phCall.body.properties.signup_page).toBe('/claude-code-guide')
      expect(phCall.body.properties.is_new).toBe(true)
      expect(phCall.body.properties.labelled).toBe(true)
    })

    it('accepts ai-workforce-monthly form submissions', async () => {
      const calls = []
      global.fetch = jest.fn(async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null })
        if (url.endsWith('/contacts/worker%40example.com') && (opts.method === 'GET' || !opts.method)) {
          return { ok: false, status: 404, json: async () => ({}) }
        }
        if (url.endsWith('/audiences/seg_pws_123/contacts') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_w1' }) }
        }
        if (url.endsWith('/contacts/worker%40example.com/segments/seg_pws_123') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_w1' }) }
        }
        if (url.endsWith('/contacts/worker%40example.com') && opts.method === 'PATCH') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_w1' }) }
        }
        if (url.endsWith('/events/send') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ sent: true }) }
        }
        if (url.includes('eu.i.posthog.com')) {
          return { ok: true, status: 200, json: async () => ({ status: 1 }) }
        }
        throw new Error(`Unexpected fetch: ${opts.method || 'GET'} ${url}`)
      })

      const resp = await submissionCreated.handler({
        headers: {},
        body: JSON.stringify({
          payload: {
            form_name: 'ai-workforce-monthly',
            data: {
              email: 'worker@example.com',
              source: 'ai-workforce',
              form_id: 'promptwritingstudio@ai-workforce',
              signup_page: '/ai-workforce',
            },
          },
        }),
      })

      expect(resp.statusCode).toBe(200)
      expect(resp.body).toBe('sent')
      expect(calls.some(c => c.method === 'POST' && c.url.endsWith('/contacts/worker%40example.com/segments/seg_pws_123'))).toBe(true)
    })

    it('skips fireWelcomeEvent on repeat signups, calls segment add, and applies set-if-empty (overwriting "unknown" but preserving existing values)', async () => {
      const calls = []
      global.fetch = jest.fn(async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null })
        if (url.endsWith('/contacts/repeat%40example.com') && (opts.method === 'GET' || !opts.method)) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              id: 'c_existing',
              properties: {
                source_surface: 'unknown',
                signup_page: '/original-page',
                signup_utm_source: 'first-touch',
              },
            }),
          }
        }
        if (url.endsWith('/audiences/seg_pws_123/contacts') && opts.method === 'POST') {
          return { ok: false, status: 409, text: async () => 'Contact already exists' }
        }
        if (url.endsWith('/contacts/repeat%40example.com/segments/seg_pws_123') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_existing' }) }
        }
        if (url.endsWith('/contacts/repeat%40example.com') && opts.method === 'PATCH') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_existing' }) }
        }
        if (url.includes('eu.i.posthog.com')) {
          return { ok: true, status: 200, json: async () => ({ status: 1 }) }
        }
        throw new Error(`Unexpected fetch: ${opts.method || 'GET'} ${url}`)
      })

      const resp = await submissionCreated.handler({
        headers: {},
        body: JSON.stringify({
          payload: {
            form_name: 'pws-newsletter',
            referrer: 'https://promptwritingstudio.com/second-page',
            data: {
              email: 'repeat@example.com',
              source: 'popup',
              signup_utm_source: 'second-touch',
              signup_utm_medium: 'social',
            },
          },
        }),
      })

      expect(resp.statusCode).toBe(200)
      const segCall = calls.find(c => c.method === 'POST' && c.url.endsWith('/contacts/repeat%40example.com/segments/seg_pws_123'))
      expect(segCall).toBeDefined()

      const welcomeCall = calls.find(c => c.url.endsWith('/events/send'))
      expect(welcomeCall).toBeUndefined()

      const patchCall = calls.find(c => c.method === 'PATCH')
      expect(patchCall).toBeDefined()
      // source_surface was "unknown" so it gets filled; signup_page and signup_utm_source were already set so preserved; signup_utm_medium was empty so filled
      expect(patchCall.body).toEqual({
        properties: {
          source_surface: 'promptwritingstudio@popup',
          signup_utm_medium: 'social',
        },
      })

      const phCall = calls.find(c => c.url.includes('eu.i.posthog.com'))
      expect(phCall.body.event).toBe('Signup Confirmed')
      expect(phCall.body.properties.is_new).toBe(false)
      expect(phCall.body.properties.$host).toBe('promptwritingstudio.com')
    })

    it('treats non-404 lookup errors as unknown so attribution is not overwritten and welcome does not re-fire', async () => {
      const calls = []
      global.fetch = jest.fn(async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null })
        if (url.endsWith('/contacts/unknown%40example.com') && (opts.method === 'GET' || !opts.method)) {
          return { ok: false, status: 500, text: async () => 'Upstream timeout' }
        }
        if (url.endsWith('/audiences/seg_pws_123/contacts') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_u' }) }
        }
        if (url.endsWith('/contacts/unknown%40example.com/segments/seg_pws_123') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_u' }) }
        }
        if (url.includes('eu.i.posthog.com')) {
          return { ok: true, status: 200, json: async () => ({ status: 1 }) }
        }
        throw new Error(`Unexpected fetch: ${opts.method || 'GET'} ${url}`)
      })

      const resp = await submissionCreated.handler({
        headers: {},
        body: JSON.stringify({
          payload: {
            form_name: 'pws-newsletter',
            data: { email: 'unknown@example.com', source: 'homepage', signup_page: '/' },
          },
        }),
      })

      expect(resp.statusCode).toBe(200)
      expect(calls.find(c => c.method === 'PATCH')).toBeUndefined()
      expect(calls.find(c => c.url.endsWith('/events/send'))).toBeUndefined()
      expect(calls.find(c => c.method === 'POST' && c.url.endsWith('/contacts/unknown%40example.com/segments/seg_pws_123'))).toBeDefined()
      const phCall = calls.find(c => c.url.includes('eu.i.posthog.com'))
      expect(phCall.body.event).toBe('Signup Confirmed')
      expect(phCall.body.properties.is_new).toBe(false)
    })

    it('falls back to per-key PATCH when batch PATCH returns 422', async () => {
      const calls = []
      global.fetch = jest.fn(async (url, opts = {}) => {
        const parsed = opts.body ? JSON.parse(opts.body) : null
        calls.push({ url, method: opts.method || 'GET', body: parsed })
        if (url.endsWith('/contacts/fallback%40example.com') && (opts.method === 'GET' || !opts.method)) {
          return { ok: false, status: 404, json: async () => ({}) }
        }
        if (url.endsWith('/audiences/seg_pws_123/contacts') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_f' }) }
        }
        if (url.endsWith('/contacts/fallback%40example.com/segments/seg_pws_123') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_f' }) }
        }
        if (url.endsWith('/contacts/fallback%40example.com') && opts.method === 'PATCH') {
          const keys = Object.keys(parsed?.properties || {})
          if (keys.length > 1 || keys[0] === 'signup_referrer') {
            return { ok: false, status: 422, text: async () => 'Invalid property' }
          }
          return { ok: true, status: 200, json: async () => ({ id: 'c_f' }) }
        }
        if (url.endsWith('/events/send') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ sent: true }) }
        }
        if (url.includes('eu.i.posthog.com')) {
          return { ok: true, status: 200, json: async () => ({ status: 1 }) }
        }
        throw new Error(`Unexpected fetch: ${opts.method || 'GET'} ${url}`)
      })

      const resp = await submissionCreated.handler({
        headers: {},
        body: JSON.stringify({
          payload: {
            form_name: 'pws-newsletter',
            data: {
              email: 'fallback@example.com',
              source: 'footer',
              signup_page: '/claude-code-guide',
              signup_referrer: 'google.com',
            },
          },
        }),
      })

      expect(resp.statusCode).toBe(200)
      const patchCalls = calls.filter(c => c.method === 'PATCH')
      expect(patchCalls.length).toBe(4) // 1 batch (422) + 3 single-key retries
      expect(patchCalls.some(c => c.body.properties.source_surface === 'promptwritingstudio@footer')).toBe(true)
      expect(patchCalls.some(c => c.body.properties.signup_page === '/claude-code-guide')).toBe(true)
    })

    it('emits Signup Failed to PostHog when Resend add-contact fails with 500', async () => {
      const calls = []
      global.fetch = jest.fn(async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null })
        if (url.endsWith('/contacts/fail%40example.com') && (opts.method === 'GET' || !opts.method)) {
          return { ok: false, status: 404, json: async () => ({}) }
        }
        if (url.endsWith('/audiences/seg_pws_123/contacts') && opts.method === 'POST') {
          return { ok: false, status: 500, text: async () => 'Internal error' }
        }
        if (url.includes('eu.i.posthog.com')) {
          return { ok: true, status: 200, json: async () => ({ status: 1 }) }
        }
        throw new Error(`Unexpected fetch: ${opts.method || 'GET'} ${url}`)
      })

      const resp = await submissionCreated.handler({
        headers: {},
        body: JSON.stringify({
          payload: {
            form_name: 'pws-newsletter',
            data: { email: 'fail@example.com', source: 'homepage' },
          },
        }),
      })

      expect(resp.statusCode).toBe(500)
      const phCall = calls.find(c => c.url.includes('eu.i.posthog.com'))
      expect(phCall).toBeDefined()
      expect(phCall.body.event).toBe('Signup Failed')
      expect(phCall.body.properties.$host).toBe('promptwritingstudio.com')
      expect(phCall.body.properties.reason).toBe('resend_write_failed')
    })
  })

  describe('pages/api/grade/[id]/email.js', () => {
    it('sends report email, attaches segment via /contacts/:email/segments/:id, patches attribution via set-if-empty, and emits Signup Confirmed', async () => {
      getRecord.mockResolvedValue(sampleGradeRecord())

      const calls = []
      global.fetch = jest.fn(async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null })
        if (url.endsWith('/emails') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'em_1' }) }
        }
        if (url.endsWith('/contacts/grader%40example.com') && (opts.method === 'GET' || !opts.method)) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              id: 'c_1',
              properties: {
                source_surface: 'bawt@word-bank',
                signup_page: '',
              },
            }),
          }
        }
        if (url.endsWith('/audiences/seg_pws_123/contacts') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_1' }) }
        }
        if (url.endsWith('/contacts/grader%40example.com/segments/seg_pws_123') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_1' }) }
        }
        if (url.endsWith('/contacts/grader%40example.com') && opts.method === 'PATCH') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_1' }) }
        }
        if (url.includes('eu.i.posthog.com')) {
          return { ok: true, status: 200, json: async () => ({ status: 1 }) }
        }
        throw new Error(`Unexpected fetch: ${opts.method || 'GET'} ${url}`)
      })

      const req = {
        method: 'POST',
        query: { id: 'grade-123' },
        headers: {
          host: 'promptwritingstudio.com',
          referer: 'https://promptwritingstudio.com/prompt-grader?utm_source=youtube',
        },
        body: {
          email: 'grader@example.com',
          source: 'prompt-grader-report',
          form_id: 'promptwritingstudio@grade-report-email',
          signup_page: '/prompt-grader',
          signup_utm_source: 'youtube',
          signup_referrer: 'youtube.com',
        },
      }
      const res = createMockRes()

      await emailHandler(req, res)

      expect(res.statusCode).toBe(200)
      expect(res.body).toEqual({
        sent: true,
        email: 'grader@example.com',
        source: 'prompt-grader-report',
      })

      const segCall = calls.find(c => c.method === 'POST' && c.url.endsWith('/contacts/grader%40example.com/segments/seg_pws_123'))
      expect(segCall).toBeDefined()

      // Existing contact already had source_surface = "bawt@word-bank", so PATCH only fills empty keys
      const patchCall = calls.find(c => c.method === 'PATCH' && c.url.endsWith('/contacts/grader%40example.com'))
      expect(patchCall).toBeDefined()
      expect(patchCall.body).toEqual({
        properties: {
          signup_page: '/prompt-grader',
          signup_utm_source: 'youtube',
          signup_referrer: 'youtube.com',
        },
      })

      const phCall = calls.find(c => c.url.includes('eu.i.posthog.com'))
      expect(phCall).toBeDefined()
      expect(phCall.body.event).toBe('Signup Confirmed')
      expect(phCall.body.properties.$host).toBe('promptwritingstudio.com')
      expect(phCall.body.properties.form_id).toBe('promptwritingstudio@grade-report-email')
      expect(phCall.body.properties.signup_page).toBe('/prompt-grader')
      expect(phCall.body.properties.is_new).toBe(false)
    })

    it('emits Signup Failed and returns 503 when RESEND_SEGMENT_ID is missing', async () => {
      delete process.env.RESEND_SEGMENT_ID
      getRecord.mockResolvedValue(sampleGradeRecord())

      const calls = []
      global.fetch = jest.fn(async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null })
        if (url.includes('eu.i.posthog.com')) {
          return { ok: true, status: 200, json: async () => ({ status: 1 }) }
        }
        throw new Error(`Unexpected fetch: ${opts.method || 'GET'} ${url}`)
      })

      const req = {
        method: 'POST',
        query: { id: 'grade-123' },
        headers: { referer: 'https://promptwritingstudio.com/prompt-grader' },
        body: { email: 'grader@example.com' },
      }
      const res = createMockRes()

      await emailHandler(req, res)

      expect(res.statusCode).toBe(503)
      expect(res.body.code).toBe('no_segment_configured')
      const phCall = calls.find(c => c.url.includes('eu.i.posthog.com'))
      expect(phCall).toBeDefined()
      expect(phCall.body.event).toBe('Signup Failed')
      expect(phCall.body.properties.reason).toBe('no_segment_configured')
      expect(calls.some(c => c.event === 'Signup Confirmed')).toBe(false)
    })

    it('emits Signup Failed and returns 502 when segment attach fails', async () => {
      getRecord.mockResolvedValue(sampleGradeRecord())

      const calls = []
      global.fetch = jest.fn(async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null })
        if (url.endsWith('/emails') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'em_1' }) }
        }
        if (url.endsWith('/contacts/segfail%40example.com') && (opts.method === 'GET' || !opts.method)) {
          return { ok: false, status: 404, json: async () => ({}) }
        }
        if (url.endsWith('/audiences/seg_pws_123/contacts') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_sf' }) }
        }
        if (url.endsWith('/contacts/segfail%40example.com/segments/seg_pws_123') && opts.method === 'POST') {
          return { ok: false, status: 500, text: async () => 'Segment error' }
        }
        if (url.includes('eu.i.posthog.com')) {
          return { ok: true, status: 200, json: async () => ({ status: 1 }) }
        }
        throw new Error(`Unexpected fetch: ${opts.method || 'GET'} ${url}`)
      })

      const req = {
        method: 'POST',
        query: { id: 'grade-123' },
        headers: { referer: 'https://promptwritingstudio.com/prompt-grader' },
        body: { email: 'segfail@example.com' },
      }
      const res = createMockRes()

      await emailHandler(req, res)

      expect(res.statusCode).toBe(502)
      expect(res.body.code).toBe('segment_add_failed')
      const phCall = calls.find(c => c.url.includes('eu.i.posthog.com'))
      expect(phCall).toBeDefined()
      expect(phCall.body.event).toBe('Signup Failed')
      expect(phCall.body.properties.reason).toBe('segment_status_500')
      expect(calls.some(c => c.body?.event === 'Signup Confirmed')).toBe(false)
    })

    it('emits Signup Failed on invalid email', async () => {
      const calls = []
      global.fetch = jest.fn(async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null })
        return { ok: true, status: 200, json: async () => ({}) }
      })

      const req = {
        method: 'POST',
        query: { id: 'grade-123' },
        headers: { referer: 'https://promptwritingstudio.com/prompt-grader' },
        body: { email: 'not-an-email' },
      }
      const res = createMockRes()

      await emailHandler(req, res)

      expect(res.statusCode).toBe(400)
      const phCall = calls.find(c => c.url.includes('eu.i.posthog.com'))
      expect(phCall).toBeDefined()
      expect(phCall.body.event).toBe('Signup Failed')
      expect(phCall.body.properties.$host).toBe('promptwritingstudio.com')
      expect(phCall.body.properties.reason).toBe('bad_email')
    })

    it('skips attribution patch when contact lookup returns non-404 error and treats is_new as false', async () => {
      getRecord.mockResolvedValue(sampleGradeRecord())

      const calls = []
      global.fetch = jest.fn(async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null })
        if (url.endsWith('/emails') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'em_1' }) }
        }
        if (url.endsWith('/contacts/unk%40example.com') && (opts.method === 'GET' || !opts.method)) {
          return { ok: false, status: 502, text: async () => 'Bad gateway' }
        }
        if (url.endsWith('/audiences/seg_pws_123/contacts') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_u' }) }
        }
        if (url.endsWith('/contacts/unk%40example.com/segments/seg_pws_123') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_u' }) }
        }
        if (url.includes('eu.i.posthog.com')) {
          return { ok: true, status: 200, json: async () => ({ status: 1 }) }
        }
        throw new Error(`Unexpected fetch: ${opts.method || 'GET'} ${url}`)
      })

      const req = {
        method: 'POST',
        query: { id: 'grade-123' },
        headers: { referer: 'https://promptwritingstudio.com/prompt-grader' },
        body: { email: 'unk@example.com', signup_page: '/prompt-grader' },
      }
      const res = createMockRes()

      await emailHandler(req, res)

      expect(res.statusCode).toBe(200)
      expect(calls.find(c => c.method === 'PATCH')).toBeUndefined()
      const phCall = calls.find(c => c.url.includes('eu.i.posthog.com'))
      expect(phCall.body.event).toBe('Signup Confirmed')
      expect(phCall.body.properties.is_new).toBe(false)
    })
  })

  describe('lib/email/resend.js PATCH 400/422 fallback & segment attach', () => {
    it('retries individual properties on PATCH 400/422 and returns partial success', async () => {
      const calls = []
      global.fetch = jest.fn(async (url, opts = {}) => {
        const parsed = opts.body ? JSON.parse(opts.body) : null
        calls.push({ url, method: opts.method || 'GET', body: parsed })
        const keys = Object.keys(parsed?.properties || {})
        if (keys.length > 1 || keys[0] === 'signup_utm_campaign') {
          return { ok: false, status: 400, text: async () => 'Unknown property' }
        }
        return { ok: true, status: 200, json: async () => ({ id: 'c_1' }) }
      })

      const result = await patchContactAttribution({
        apiKey: 're_test_key',
        email: 'patch@example.com',
        existingProperties: {},
        attribution: {
          source_surface: 'promptwritingstudio@grade-report-email',
          signup_utm_campaign: 'test',
        },
      })

      expect(result.patched).toBe(true)
      expect(result.properties).toEqual({ source_surface: 'promptwritingstudio@grade-report-email' })
      expect(calls.length).toBe(3)
    })

    it('always calls POST /contacts/:email/segments/:id on existing contacts', async () => {
      const calls = []
      global.fetch = jest.fn(async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET' })
        if (url.endsWith('/contacts/ex%40example.com') && (opts.method === 'GET' || !opts.method)) {
          return { ok: true, status: 200, json: async () => ({ id: 'c_ex', properties: {} }) }
        }
        if (url.endsWith('/audiences/seg_pws_123/contacts') && opts.method === 'POST') {
          return { ok: false, status: 409, text: async () => 'Already exists' }
        }
        if (url.endsWith('/contacts/ex%40example.com/segments/seg_pws_123') && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ id: 'c_ex' }) }
        }
        throw new Error(`Unexpected fetch: ${opts.method || 'GET'} ${url}`)
      })

      const res = await addContactToSegment({
        apiKey: 're_test_key',
        segmentId: 'seg_pws_123',
        email: 'ex@example.com',
      })

      expect(res).toEqual({ added: true, exists: true })
      expect(calls.some(c => c.method === 'POST' && c.url.endsWith('/contacts/ex%40example.com/segments/seg_pws_123'))).toBe(true)
    })
  })

  describe('Netlify Forms declarations & client form wiring', () => {
    const root = path.resolve(__dirname, '../..')

    it('declares both pws-newsletter and ai-workforce-monthly in public/__forms.html', () => {
      const html = fs.readFileSync(path.join(root, 'public/__forms.html'), 'utf8')
      expect(html).toContain('name="pws-newsletter"')
      expect(html).toContain('name="ai-workforce-monthly"')
    })

    it('includes bot-field in EmailCapture URLSearchParams', () => {
      const src = fs.readFileSync(path.join(root, 'components/ui/EmailCapture.js'), 'utf8')
      expect(src).toContain("body.append('bot-field'")
    })

    it('wires /ai-prompt-examples capture modal to POST to /__forms.html with bot-field and attribution', () => {
      const src = fs.readFileSync(path.join(root, 'pages/ai-prompt-examples.js'), 'utf8')
      expect(src).toContain("fetch('/__forms.html'")
      expect(src).toContain("body.append('form-name', 'pws-newsletter')")
      expect(src).toContain("body.append('bot-field'")
      expect(src).toContain('readClientAttribution(')
      expect(src).not.toContain("console.log('Email submitted:'")
      expect(src).not.toContain('Complete Prompt Library with 500+ examples')
    })
  })
})
