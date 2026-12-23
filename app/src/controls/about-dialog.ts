/** 「このアプリについて」のダイアログを、インフォボタンで開閉する。閉じるボタンとEscキーはdialog要素の標準動作に任せる。 */
const dialog = document.querySelector<HTMLDialogElement>('#about-dialog')
const opener = document.querySelector<HTMLButtonElement>('#about-open')

if (dialog && opener) {
    opener.addEventListener('click', () => dialog.showModal())
    // ダイアログの外側の背景をクリックしても閉じる
    dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return
        const rect = dialog.getBoundingClientRect()
        const inside =
            event.clientX >= rect.left &&
            event.clientX <= rect.right &&
            event.clientY >= rect.top &&
            event.clientY <= rect.bottom
        if (!inside) dialog.close()
    })
}
