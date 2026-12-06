import { expect, test } from 'bun:test'
import { extractMediaMetadata } from '../../server/utils/media-metadata'

const text = (value: string) => Buffer.from(value, 'latin1')
const int = (value: number) => {
  const data = Buffer.alloc(4)
  data.writeUInt32BE(value)
  return data
}
const atom = (type: string | number, ...data: Buffer[]) => {
  const payload = Buffer.concat(data)
  return Buffer.concat([int(payload.length + 8), typeof type === 'string' ? text(type) : int(type), payload])
}

test('reads legacy QuickTime coordinates after a large media payload without reading that payload', async () => {
  const media = atom('mdat', Buffer.alloc(2 * 1024 * 1024))
  const movie = atom('moov', atom('udta', atom('©xyz', int(0x00150000), text('+00.0000-043.2000/'))))
  const file = Buffer.concat([atom('ftyp', text('qt  ')), media, movie])
  const offsets: number[] = []
  const metadata = await extractMediaMetadata(async (offset, length) => {
    offsets.push(offset)
    return file.subarray(offset, offset + length)
  }, file.length, 'video/quicktime')
  expect(metadata).toEqual({ latitude: 0, longitude: -43.2 })
  expect(offsets).toEqual([0, 2 * 1024 * 1024])
})

test('reads indexed QuickTime metadata and rejects out-of-range GPS', async () => {
  const file = atom('moov', atom('mvhd', int(0), int(3_800_000_000)), atom('meta', int(0),
    atom('keys', int(0), int(2),
      atom('mdta', text('com.apple.quicktime.location.ISO6709')),
      atom('mdta', text('com.apple.quicktime.creationdate')),
    ),
    atom('ilst',
      atom(1, atom('data', int(1), int(0), text('+91.000-043.200/'))),
      atom(2, atom('data', int(1), int(0), text('2023-08-12T10:00:00-03:00'))),
    ),
  ))
  const read = async (offset: number, length: number) => file.subarray(offset, offset + length)
  expect(await extractMediaMetadata(read, file.length, 'video/mp4')).toEqual({ recordedAt: new Date('2023-08-12T13:00:00Z') })
  expect(await extractMediaMetadata(read, 7, 'video/mp4')).toEqual({})
})

test('falls back to the movie header creation date in either timestamp width', async () => {
  for (const [header, expected] of [
    [atom('mvhd', int(0), int(3_800_000_000)), new Date('2024-05-31T03:33:20Z')],
    [atom('mvhd', int(1 << 24), int(1), int(0)), new Date('2040-02-06T06:28:16Z')],
  ] as const) {
    const file = atom('moov', header)
    expect(await extractMediaMetadata(async (offset, length) => file.subarray(offset, offset + length), file.length, 'video/mp4'))
      .toEqual({ recordedAt: expected })
  }
})

test('reads signed 16.16 longitude and latitude from a 3GPP location box', async () => {
  const file = atom('moov', atom('udta', atom('loci',
    Buffer.alloc(6), text('Cape Town\0'), Buffer.alloc(1),
    int(18.5 * 65536), int((-33.875 * 65536) >>> 0), int(0), text('earth\0\0'),
  )))
  expect(await extractMediaMetadata(async (offset, length) => file.subarray(offset, offset + length), file.length, 'video/3gpp'))
    .toEqual({ latitude: -33.875, longitude: 18.5 })
})

test('reads EXIF GPS direction and coordinates from a JPEG', async () => {
  // Little-endian TIFF with a GPS IFD containing latitude/longitude refs and rational DMS values.
  const tiff = Buffer.from(
    '49492a0008000000010025880400010000001a00000000000000' +
    '0400010002000200000053000000020005000300000050000000' +
    '03000200020000004500000004000500030000006800000000000000' +
    '210000000100000036000000010000000000000001000000' +
    '12000000010000001e000000010000000000000001000000',
    'hex',
  )
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, tiff.length + 8])
  const file = Buffer.concat([header, text('Exif\0\0'), tiff, Buffer.from([0xff, 0xd9])])
  expect(await extractMediaMetadata(async (offset, length) => file.subarray(offset, offset + length), file.length, 'image/jpeg'))
    .toEqual({ latitude: -33.9, longitude: 18.5 })
})

test('applies the original EXIF timezone offset to the capture date', async () => {
  const file = Buffer.from(
    'ffd8ffe1005c4578696600004d4d002a00000008000187690004000000010000001a00000000' +
    '000290030002000000140000003890110002000000070000004c00000000323032313a30363a' +
    '31342032333a30343a3030002b30353a30300000ffd9',
    'hex',
  )
  expect(await extractMediaMetadata(async (offset, length) => file.subarray(offset, offset + length), file.length, 'image/jpeg'))
    .toEqual({ recordedAt: new Date('2021-06-14T18:04:00Z') })
})
