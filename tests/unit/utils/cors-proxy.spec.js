import { fetchWithCorsProxy } from '../../../src/js/utils/cors-proxy.js';

function createHeaders(contentType) {
    return {
        get: (name) => (name === 'content-type' ? contentType : null)
    };
}

describe('utils/cors-proxy', () => {
    let originalFetch;

    beforeEach(() => {
        originalFetch = global.fetch;
        global.fetch = jest.fn();
        jest.spyOn(console, 'log').mockImplementation(() => {});
    });

    afterEach(() => {
        if (originalFetch) {
            global.fetch = originalFetch;
        } else {
            delete global.fetch;
        }
        jest.restoreAllMocks();
    });

    test('accepts direct application/ld+json responses as valid JSON', async () => {
        const directData = [{ 'o:id': 2 }];
        const fetchMock = global.fetch.mockResolvedValue({
            ok: true,
            status: 200,
            statusText: 'OK',
            headers: createHeaders('application/ld+json'),
            json: jest.fn().mockResolvedValue(directData),
            text: jest.fn()
        });

        const result = await fetchWithCorsProxy('https://maastricht.example/api/items');

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(result).toEqual({
            data: directData,
            method: 'direct',
            proxyUsed: null,
            success: true
        });
    });

    test('tries the configured proxies in order after a browser-style CORS failure', async () => {
        const proxiedJson = JSON.stringify([{ 'o:id': 1092 }]);
        const fetchMock = global.fetch
            .mockRejectedValueOnce(new Error('Failed to fetch'))
            .mockResolvedValueOnce({ ok: false, status: 401, statusText: 'Unauthorized' })
            .mockRejectedValueOnce(new Error('Failed to fetch'))
            .mockResolvedValueOnce({
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: createHeaders('text/plain; charset=utf-8'),
                json: jest.fn(),
                text: jest.fn().mockResolvedValue(proxiedJson)
            });

        const source = 'https://radboud.example/api/items?page=5&per_page=2';
        const encoded = encodeURIComponent(source);
        const result = await fetchWithCorsProxy(source);

        expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
            source,
            `https://api.cors.lol/?url=${encoded}`,
            `https://api.allorigins.win/get?url=${encoded}`,
            `https://api.codetabs.com/v1/proxy/?quest=${encoded}`
        ]);
        expect(result).toEqual({
            data: [{ 'o:id': 1092 }],
            method: 'proxy',
            proxyUsed: 'CodeTabs Proxy',
            success: true
        });
    });
});
