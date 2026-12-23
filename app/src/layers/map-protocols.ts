import { addProtocol, removeProtocol } from 'maplibre-gl'
import { Protocol } from 'pmtiles'

/** 地名・降水・赤外雲画像で同じPMTilesプロトコルとキャッシュを使う。 */
export function registerMapProtocols() {
    const protocol = new Protocol()
    addProtocol('pmtiles', protocol.tile)
    return () => removeProtocol('pmtiles')
}
