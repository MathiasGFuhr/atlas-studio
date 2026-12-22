import { describe, expect, it } from 'vitest'
import {
  exportFileName,
  formatExportTimestamp,
  initialEditorExportStatus,
  mergeLiveEditorExportStatus,
} from './editorExportStatus'

describe('editorExportStatus', () => {
  it('extrai o nome do arquivo em caminhos Windows e POSIX', () => {
    expect(exportFileName('D:\\Musicas\\Reason\\Exportação\\Reason for My Song.mp4')).toBe(
      'Reason for My Song.mp4',
    )
    expect(exportFileName('/tmp/export/video-v2.mp4')).toBe('video-v2.mp4')
    expect(exportFileName('')).toBe('')
  })

  it('só considera exportado quando lastExportPath existe no disco', () => {
    expect(
      initialEditorExportStatus({
        lastExportPath: 'D:/Music/Exportação/clipe.mp4',
        lastExportExists: true,
        lastExportAt: '2026-12-21T11:30:00.000Z',
      }),
    ).toEqual({
      exported: true,
      outputPath: 'D:/Music/Exportação/clipe.mp4',
      exportedAt: '2026-12-21T11:30:00.000Z',
    })

    expect(
      initialEditorExportStatus({
        lastExportPath: 'D:/Music/Exportação/removido.mp4',
        lastExportExists: false,
        lastExportAt: null,
      }),
    ).toEqual({
      exported: false,
      outputPath: null,
      exportedAt: null,
    })
  })

  it('atualiza o status imediatamente ao concluir um export de vídeo único, mas ignora cenas cortadas', () => {
    const empty = { exported: false, outputPath: null, exportedAt: null }
    const clipsDone = mergeLiveEditorExportStatus(empty, {
      projectId: 'p1',
      projectName: 'Clipe',
      mode: 'clips',
      status: 'done',
      percent: 100,
      message: 'Cenas exportadas.',
      outputPath: 'D:/Music/Exportação',
      error: null,
      updatedAt: Date.UTC(2026, 11, 21, 11, 40, 0),
    })
    expect(clipsDone.exported).toBe(false)

    const rangeDone = mergeLiveEditorExportStatus(empty, {
      projectId: 'p1',
      projectName: 'Clipe',
      mode: 'single',
      isRange: true,
      status: 'done',
      percent: 100,
      message: 'Trecho exportado.',
      outputPath: 'D:/Music/Exportação/Clipe - trecho 00m15s-01m33s.mp4',
      error: null,
      updatedAt: Date.UTC(2026, 11, 21, 11, 40, 0),
    })
    expect(rangeDone.exported).toBe(false)

    const singleDone = mergeLiveEditorExportStatus(empty, {
      projectId: 'p1',
      projectName: 'Clipe',
      mode: 'single',
      status: 'done',
      percent: 100,
      message: 'Vídeo exportado.',
      outputPath: 'D:/Music/Exportação/Clipe.mp4',
      error: null,
      updatedAt: Date.UTC(2026, 11, 21, 11, 40, 0),
    })
    expect(singleDone).toEqual({
      exported: true,
      outputPath: 'D:/Music/Exportação/Clipe.mp4',
      exportedAt: '2026-12-21T11:40:00.000Z',
    })
  })

  it('formata timestamps válidos e retorna vazio para entradas inválidas', () => {
    const formatted = formatExportTimestamp(new Date(2026, 11, 21, 8, 5).toISOString())
    expect(formatted).toBe('21/12 às 08:05')
    expect(formatExportTimestamp('')).toBe('')
    expect(formatExportTimestamp('invalido')).toBe('')
  })
})
