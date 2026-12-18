import type {
  DatasetId,
  DatasetIdWithStateFIPSCode,
} from '../../data/config/DatasetMetadata'
import { getDataManager } from '../../utils/globals'

function download(filename: string, content: string) {
  const element = document.createElement('a')
  element.setAttribute(
    'href',
    'data:text/csv;charset=utf-8,' + encodeURIComponent(content),
  )
  element.setAttribute('download', filename)

  element.style.display = 'none'
  document.body.appendChild(element)
  element.click()
  document.body.removeChild(element)
}

// The years go in the name because a current table's rows carry none, e.g.
// "HET - Population by race/ethnicity and state (data from 2024).csv"
export function getDownloadFilename(name: string, dataYears?: string): string {
  const years = dataYears ? ` (data from ${dataYears})` : ''
  return `HET - ${name}${years}.csv`
}

// Returns true if the dataset downloads successfully and otherwise false
async function downloadDataset(
  datasetId: DatasetId | DatasetIdWithStateFIPSCode,
  dataYears?: string,
) {
  try {
    const dataset = await getDataManager().loadDataset(datasetId)
    download(
      getDownloadFilename(dataset.metadata.name, dataYears),
      dataset.toCsvString(),
    )
    return true
  } catch (_e) {
    return false
  }
}

export default downloadDataset
