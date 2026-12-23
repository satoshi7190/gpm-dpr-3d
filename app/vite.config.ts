import { networkInterfaces } from 'node:os'
import { defineConfig, loadEnv, type HtmlTagDescriptor } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import { qrcode } from 'vite-plugin-qrcode'

/** スマホから開けるアドレスを1つ選ぶ。VPNや仮想の接続は、スマホからつながらないので除く。 */
function lanAddress() {
    return Object.entries(networkInterfaces())
        .filter(([name]) => !/^(lo|utun|tun|tap|bridge|awdl|llw|docker|veth|vmnet)/.test(name))
        .flatMap(([, addresses]) => addresses ?? [])
        .find(({ family, internal }) => family === 'IPv4' && !internal)?.address
}

export default defineConfig(({ mode }) => {
    const { SITE_URL } = loadEnv(mode, process.cwd(), 'SITE_URL')
    const siteUrl = SITE_URL ? new URL(SITE_URL) : undefined
    if (siteUrl) {
        if (!['http:', 'https:'].includes(siteUrl.protocol) || siteUrl.search || siteUrl.hash) {
            throw new Error(
                'SITE_URLにはクエリやフラグメントを含まない公開サイトのURLを指定してください。',
            )
        }
        if (!siteUrl.pathname.endsWith('/')) siteUrl.pathname += '/'
    }
    const imageUrl = siteUrl ? new URL('ogp.png', siteUrl).href : './ogp.png'

    return {
        base: './',
        plugins: [
            tailwindcss(),
            // pnpm mobile でLANに公開したときだけ、スマホで開くためのQRコードを端末に出す
            qrcode({ filter: (url) => new URL(url).hostname === lanAddress() }),
            {
                name: 'gpm-social-metadata',
                transformIndexHtml(html) {
                    const tags: HtmlTagDescriptor[] = [
                        {
                            tag: 'meta',
                            attrs: { property: 'og:image', content: imageUrl },
                            injectTo: 'head-prepend',
                        },
                        { tag: 'meta', attrs: { name: 'twitter:image', content: imageUrl } },
                    ]
                    if (siteUrl) {
                        tags.push(
                            { tag: 'meta', attrs: { property: 'og:url', content: siteUrl.href } },
                            { tag: 'link', attrs: { rel: 'canonical', href: siteUrl.href } },
                        )
                    }
                    // 構造化データにも、公開先のURLと画像を足す
                    const structured = html.replace(
                        /(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/,
                        (_, open: string, json: string, close: string) =>
                            open +
                            JSON.stringify({
                                ...JSON.parse(json),
                                ...(siteUrl && { url: siteUrl.href, image: imageUrl }),
                            }) +
                            close,
                    )
                    return { html: structured, tags }
                },
            },
        ],
        build: { rolldownOptions: { input: { main: 'index.html' } } },
        worker: { format: 'es' },
    }
})
