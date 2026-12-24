// 読み直すまでに待つ時間。要素の数だけ読み直す
const RETRY_DELAYS_MS = [300, 1000, 2500]

function wait(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        const cancel = () => {
            clearTimeout(timer)
            reject(signal!.reason)
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', cancel)
            resolve()
        }, ms)
        signal?.addEventListener('abort', cancel, { once: true })
    })
}

/** 失敗したら、少し待ってからやり直す。中断したときと、canRetry が false の失敗はやり直さない */
export async function retry<T>(
    task: () => Promise<T>,
    canRetry: (error: unknown) => boolean,
    signal?: AbortSignal,
): Promise<T> {
    for (const delay of RETRY_DELAYS_MS) {
        try {
            return await task()
        } catch (error) {
            signal?.throwIfAborted()
            if (!canRetry(error)) throw error
        }
        await wait(delay, signal)
    }
    return task()
}

/** 接続の失敗は fetch が TypeError にする */
export const isNetworkError = (error: unknown) => error instanceof TypeError

/** 接続に失敗したら読み直す fetch */
export function fetchWithRetry(url: URL, signal: AbortSignal) {
    return retry(() => fetch(url, { signal }), isNetworkError, signal)
}
