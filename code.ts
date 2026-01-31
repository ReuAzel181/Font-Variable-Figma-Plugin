type Mode = 'auto' | 'manual'

type GeneratePayload = {
  rootFolder: string
  sizes: string[]
  baseSize: number
  mode: Mode
  manualSizes: Record<string, number>
  weights: string[]
  fontFamily: string
  lineHeight: number | string
  letterSpacing: number | string
  bindVariables: boolean
  variableCollection: string
  variableMethod?: 'new' | 'existing'
  sizeVariableSelections: Record<string, string>
  sizeVariablesActive: boolean
}

type Preset = {
  id: string
  name: string
  payload: GeneratePayload
}

type GenerateMessage = {
  type: 'generate'
  payload: GeneratePayload
}

type CancelMessage = {
  type: 'cancel'
}

type PreviewMessage = {
  type: 'preview'
  payload: GeneratePayload
}

type FontStylesMessage = {
  type: 'list-font-styles'
  fontFamily: string
}

type CollectionsMessage = {
  type: 'get-collections'
}

type DetectSizeVariablesMessage = {
  type: 'detect-size-variables'
  payload: GeneratePayload
}

type AvailableFontsMessage = {
  type: 'get-available-fonts'
}

type SavePresetMessage = {
  type: 'save-preset'
  name: string
  payload: GeneratePayload
}

type GetPresetsMessage = {
  type: 'get-presets'
}

type DeletePresetMessage = {
  type: 'delete-preset'
  id: string
}

const SIZE_GROUPS = ['xLarge', 'Large', 'Medium', 'Regular', 'Small', 'xSmall', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'] as const

const WEIGHT_STYLE_MAP: Record<string, string> = {
  Thin: 'Thin',
  Light: 'Light',
  Regular: 'Regular',
  Medium: 'Medium',
  SemiBold: 'Semi Bold',
  Bold: 'Bold',
  ExtraBold: 'Extra Bold',
  Black: 'Black'
}

const SIZE_RATIOS: Record<string, number> = {
  xLarge: 2,
  Large: 1.5,
  Medium: 1.25,
  Regular: 1,
  Small: 0.875,
  xSmall: 0.75,
  H1: 3,
  H2: 2.25,
  H3: 1.75,
  H4: 1.375,
  H5: 1.125,
  H6: 1
}

const SIZE_ALIASES: Record<string, string[]> = {
  xLarge: ['xlarge', 'x_large', 'xl', 'text_xlarge', 'text_x_large', 'text-xl', 'text xl'],
  Large: ['large', 'l', 'lg', 'text_large', 'text_l', 'text-lg', 'text lg'],
  Medium: ['medium', 'm', 'md', 'text_medium', 'text_m', 'text-md', 'text md'],
  Regular: ['regular', 'default', 'base', 'text_default', 'text_regular', 'text'],
  Small: ['small', 's', 'sm', 'text_small', 'text_s', 'text-sm', 'text sm'],
  xSmall: ['xsmall', 'x_small', 'xs', 'text_xsmall', 'text_x_small', 'text-xs', 'text xs'],
  H1: ['h1', 'heading_1', 'heading 1', 'headings_h1', 'headings_1', 'headings h1', 'headings 1'],
  H2: ['h2', 'heading_2', 'heading 2', 'headings_h2', 'headings_2', 'headings h2', 'headings 2'],
  H3: ['h3', 'heading_3', 'heading 3', 'headings_h3', 'headings_3', 'headings h3', 'headings 3'],
  H4: ['h4', 'heading_4', 'heading 4', 'headings_h4', 'headings_4', 'headings h4', 'headings 4'],
  H5: ['h5', 'heading_5', 'heading 5', 'headings_h5', 'headings_5', 'headings h5', 'headings 5'],
  H6: ['h6', 'heading_6', 'heading 6', 'headings_h6', 'headings_6', 'headings h6', 'headings 6']
}

figma.showUI(__html__, { width: 420, height: 640 })

let overwriteConfirmationKey: string | null = null

const postError = (message: string) => {
  figma.ui.postMessage({ type: 'error', message })
}

const postSuccess = (message: string) => {
  figma.ui.postMessage({ type: 'success', message })
}

const normalizeFolder = (value: string) => value.trim().replace(/^\/+|\/+$/g, '')

const ensureFontsLoaded = async (family: string, weights: string[]) => {
  const stylesToLoad = Array.from(
    new Set(weights.map((w) => WEIGHT_STYLE_MAP[w] ?? w))
  )
  const failed: string[] = []
  const loaded: string[] = []
  
  for (const style of stylesToLoad) {
    try {
      await figma.loadFontAsync({ family: family.trim(), style })
      loaded.push(style)
    } catch (e) {
      failed.push(style)
    }
  }
  
  // Map back loaded styles to weights
  const availableWeights = weights.filter(w => {
    const style = WEIGHT_STYLE_MAP[w] ?? w
    return loaded.indexOf(style) !== -1
  })

  return { availableWeights, failed }
}

const applyTemplate = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '')

const normalizeVariableName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')

const matchesAlias = (normalizedName: string, alias: string) => {
  // Prevent matching "heading" or "display" variables if the alias doesn't explicitly ask for it
  if ((normalizedName.includes('heading') && !alias.includes('heading')) || 
      (normalizedName.includes('display') && !alias.includes('display'))) {
    return false
  }
  
  if (normalizedName === alias) return true
  if (normalizedName.startsWith(`${alias}_`)) return true
  if (normalizedName.endsWith(`_${alias}`)) return true
  if (normalizedName.includes(`_${alias}_`)) return true
  return false
}

const scoreVariable = (variable: Variable, aliases: string[]) => {
  let score = 0
  const normalizedName = normalizeVariableName(variable.name)
  
  // High penalty for Heading/Display variables when looking for standard sizes
  // (unless the alias specifically targets them, which is handled in matchesAlias check, 
  // but here we penalize generic matches that might have slipped through or are numeric matches)
  if (normalizedName.includes('heading') || normalizedName.includes('display')) {
    // Check if any alias actually requests heading/display
    const requestsHeading = aliases.some(a => a.includes('heading') || a.includes('display'))
    if (!requestsHeading) {
      score -= 100
    }
  }

  // Preference for "Text" variables
  if (normalizedName.includes('text')) {
    score += 20
  }

  // Preference for exact or close matches to aliases
  for (const alias of aliases) {
    const normalizedAlias = normalizeVariableName(alias)
    if (normalizedName === normalizedAlias) {
      score += 50
      break
    }
    if (normalizedName.includes(normalizedAlias)) {
      score += 10
    }
  }
  
  // Shorter names are often better (e.g. "Text/Regular" vs "Text/Regular_Copy")
  score -= normalizedName.length * 0.5

  return score
}

const DEFAULT_NAME_TEMPLATE = '{root}/{size}/{weight}'
const NUMBER_MATCH_TOLERANCE = 0.5
const LINE_HEIGHT_ALIASES = ['line_height', 'lineheight', 'leading']
const LETTER_SPACING_ALIASES = ['letter_spacing', 'letterspacing', 'tracking']

const getVariableNumberValue = (variable: Variable, defaultModeId: string) => {
  const value = variable.valuesByMode[defaultModeId]
  return typeof value === 'number' ? value : null
}

const detectSizeVariables = (
  variables: Variable[],
  sizes: string[],
  sizeMap: Map<string, number> | null,
  defaultModeId: string
) => {
  const matches = new Map<string, Variable>()
  const missing: string[] = []
  const available = [...variables]

  sizes.forEach((size) => {
    const aliases = SIZE_ALIASES[size] ?? [size.toLowerCase()]
    const found = available.find((variable) => {
      const normalized = normalizeVariableName(variable.name)
      return aliases.some((alias) => matchesAlias(normalized, normalizeVariableName(alias)))
    })
    if (found) {
      available.splice(available.indexOf(found), 1)
      matches.set(size, found)
    } else {
      missing.push(size)
    }
  })

  if (sizeMap) {
    missing.slice().forEach((size) => {
      const expected = sizeMap.get(size)
      if (!Number.isFinite(expected)) return
      const found = available.find((variable) => {
        const value = getVariableNumberValue(variable, defaultModeId)
        if (value === null || !Number.isFinite(value)) return false
        return Math.abs(value - (expected as number)) <= NUMBER_MATCH_TOLERANCE
      })
      if (found) {
        available.splice(available.indexOf(found), 1)
        matches.set(size, found)
        const index = missing.indexOf(size)
        if (index !== -1) missing.splice(index, 1)
      }
    })
  }

  return { matches, missing }
}

const findVariableByAliases = (variables: Variable[], aliases: string[]) =>
  variables.find((variable) => {
    const normalized = normalizeVariableName(variable.name)
    return aliases.some((alias) => matchesAlias(normalized, normalizeVariableName(alias)))
  }) ?? null

const buildSizeVariableCandidates = (
  variables: Variable[],
  sizes: string[],
  sizeMap: Map<string, number> | null,
  defaultModeId: string
) =>
  sizes.map((size) => {
    const aliases = SIZE_ALIASES[size] ?? [size.toLowerCase()]
    const expected = sizeMap?.get(size)
    const seen = new Set<string>()
    const options = variables.filter((variable) => {
      const normalized = normalizeVariableName(variable.name)
      const aliasMatch = aliases.some((alias) => matchesAlias(normalized, normalizeVariableName(alias)))
      const value = getVariableNumberValue(variable, defaultModeId)
      const numericMatch =
        Number.isFinite(expected) &&
        value !== null &&
        Number.isFinite(value) &&
        Math.abs(value - (expected as number)) <= NUMBER_MATCH_TOLERANCE
      if (aliasMatch || numericMatch) {
        if (seen.has(variable.id)) return false
        seen.add(variable.id)
        return true
      }
      return false
    })
    
    // Sort options by score
    options.sort((a, b) => {
      const scoreA = scoreVariable(a, aliases)
      const scoreB = scoreVariable(b, aliases)
      return scoreB - scoreA
    })

    return {
      size,
      options: options.map((variable) => ({
        id: variable.id,
        name: variable.name,
        value: getVariableNumberValue(variable, defaultModeId)
      }))
    }
  })

const validatePayload = (payload: GeneratePayload): { ok: true; rootFolder: string } | { ok: false; error: string } => {
  const rootFolder = normalizeFolder(payload.rootFolder || '')
  if (!rootFolder) return { ok: false, error: 'Root folder name is required.' }
  if (!payload.sizes.length) return { ok: false, error: 'Select at least one size group.' }
  if (!payload.weights.length) return { ok: false, error: 'Select at least one font weight.' }
  if (!payload.fontFamily.trim()) return { ok: false, error: 'Font family is required.' }
  if (payload.lineHeight !== 'Auto' && !Number.isFinite(payload.lineHeight)) return { ok: false, error: 'Line height must be a number or "Auto".' }
  if (payload.letterSpacing !== 'Auto' && !Number.isFinite(payload.letterSpacing)) return { ok: false, error: 'Letter spacing must be a number or "Auto".' }
  if (payload.mode === 'auto') {
    if (!Number.isFinite(payload.baseSize) || payload.baseSize <= 0) {
      return { ok: false, error: 'Base font size must be greater than 0.' }
    }
  } else {
    for (const size of payload.sizes) {
      const value = payload.manualSizes[size]
      if (!Number.isFinite(value) || value <= 0) {
        return { ok: false, error: `Manual size for ${size} must be greater than 0.` }
      }
    }
  }
  if (payload.bindVariables) {
    if (!payload.variableCollection.trim()) return { ok: false, error: 'Variable collection is required.' }
    return { ok: true, rootFolder }
  }
  return { ok: true, rootFolder }
}

const resolveSizes = (payload: GeneratePayload) => {
  const sizeMap = new Map<string, number>()
  if (payload.mode === 'manual') {
    payload.sizes.forEach((size) => {
      sizeMap.set(size, payload.manualSizes[size])
    })
    return sizeMap
  }
  SIZE_GROUPS.forEach((size) => {
    if (payload.sizes.indexOf(size) === -1) return
    const ratio = SIZE_RATIOS[size] ?? 1
    const value = Math.round(payload.baseSize * ratio)
    sizeMap.set(size, value)
  })
  return sizeMap
}

figma.ui.onmessage = async (
  msg: GenerateMessage | CancelMessage | PreviewMessage | FontStylesMessage | CollectionsMessage | DetectSizeVariablesMessage | AvailableFontsMessage | SavePresetMessage | GetPresetsMessage | DeletePresetMessage
) => {
  if (msg.type === 'save-preset') {
    const presets = ((await figma.clientStorage.getAsync('presets')) as Preset[] | undefined) || []
    const newPreset = { id: Date.now().toString(), name: msg.name, payload: msg.payload }
    presets.push(newPreset)
    await figma.clientStorage.setAsync('presets', presets)
    figma.ui.postMessage({ type: 'presets-list', presets })
    return
  }

  if (msg.type === 'get-presets') {
    const presets = ((await figma.clientStorage.getAsync('presets')) as Preset[] | undefined) || []
    figma.ui.postMessage({ type: 'presets-list', presets })
    return
  }

  if (msg.type === 'delete-preset') {
    let presets = ((await figma.clientStorage.getAsync('presets')) as Preset[] | undefined) || []
    presets = presets.filter((p) => p.id !== msg.id)
    await figma.clientStorage.setAsync('presets', presets)
    figma.ui.postMessage({ type: 'presets-list', presets })
    return
  }

  if (msg.type === 'get-collections') {
    const collections = await figma.variables.getLocalVariableCollectionsAsync()
    // Return all collections without filtering, as user reported issues with missing collections.
    // We will still attempt to find a default 'Typography' collection if it exists.
    const collectionNames = collections.map(c => c.name)
    
    // Determine default selection
    let defaultSelection = collectionNames.find(name => name.toLowerCase() === 'typography')
    if (!defaultSelection && collectionNames.length > 0) {
      defaultSelection = collectionNames[0]
    }
    
    figma.ui.postMessage({ 
      type: 'collections', 
      collections: collectionNames,
      defaultSelection
    })
    return
  }

  if (msg.type === 'detect-size-variables') {
    const collectionName = msg.payload.variableCollection.trim()
    if (!collectionName) {
      figma.ui.postMessage({ type: 'detected-size-variables', error: 'Variable collection is required.' })
      return
    }
    const collections = await figma.variables.getLocalVariableCollectionsAsync()
    const collection =
      collections.find((c) => c.name === collectionName) ??
      collections.find((c) => c.name.toLowerCase() === collectionName.toLowerCase())
    if (!collection) {
      figma.ui.postMessage({ type: 'detected-size-variables', error: `Variable collection not found: ${collectionName}` })
      return
    }
    const variables = await figma.variables.getLocalVariablesAsync()
    const collectionVariables = variables.filter((v) => v.variableCollectionId === collection.id)
    const sizeMap = resolveSizes(msg.payload)
    const sizes = msg.payload.sizes.length ? msg.payload.sizes : [...SIZE_GROUPS]
    const candidates = buildSizeVariableCandidates(collectionVariables, sizes, sizeMap, collection.defaultModeId)
    const missing = candidates.filter((group) => !group.options.length).map((group) => group.size)
    figma.ui.postMessage({
      type: 'detected-size-variables',
      candidates,
      missing
    })
    return
  }

  if (msg.type === 'list-font-styles') {
    const fonts = await figma.listAvailableFontsAsync()
    const styles = fonts
      .filter((font) => font.fontName.family === msg.fontFamily.trim())
      .map((font) => font.fontName.style)
    figma.ui.postMessage({ type: 'font-styles', styles })
    return
  }

  if (msg.type === 'get-available-fonts') {
    const fonts = await figma.listAvailableFontsAsync()
    const families = new Set(fonts.map((f) => f.fontName.family))
    figma.ui.postMessage({ type: 'available-fonts', fonts: Array.from(families).sort() })
    return
  }

  if (msg.type === 'cancel') {
    figma.closePlugin()
    return
  }

  if (msg.type !== 'generate' && msg.type !== 'preview') return

  const validation = validatePayload(msg.payload)
  if (!validation.ok) {
    postError(validation.error)
    return
  }

  const rootFolder = validation.rootFolder
  const sizes = msg.payload.sizes
  const weights = msg.payload.weights
  const sizeMap = resolveSizes(msg.payload)

  for (const [size, value] of sizeMap.entries()) {
    if (!Number.isFinite(value) || value <= 0) {
      postError(`Computed font size for ${size} must be greater than 0.`)
      return
    }
  }

  const targetNames: string[] = []
  for (const size of SIZE_GROUPS) {
    if (sizes.indexOf(size) === -1) continue
    for (const weight of weights) {
      const targetName = applyTemplate(DEFAULT_NAME_TEMPLATE, {
        root: rootFolder,
        size,
        weight
      })
      targetNames.push(targetName)
    }
  }

  const existingStyles = await figma.getLocalTextStylesAsync()
  const existingByName = new Map(existingStyles.map((style) => [style.name, style]))
  const conflicts = targetNames.filter((name) => existingByName.has(name))

  if (msg.type === 'preview') {
    const previewIssues: string[] = []
    if (msg.payload.bindVariables) {
      const collectionName = msg.payload.variableCollection.trim()
      const collections = await figma.variables.getLocalVariableCollectionsAsync()
      const collection =
        collections.find((c) => c.name === collectionName) ??
        collections.find((c) => c.name.toLowerCase() === collectionName.toLowerCase())
      if (!collection) {
        previewIssues.push(`Missing variable collection: ${collectionName}`)
      } else {
        const variables = await figma.variables.getLocalVariablesAsync()
        const collectionVariables = variables.filter((v) => v.variableCollectionId === collection.id)
        const collectionById = new Map(collectionVariables.map((variable) => [variable.id, variable]))
        const selectedIds = msg.payload.sizeVariableSelections || {}
        const selectedSizes = new Set(Object.keys(selectedIds))
        const missingSizes: string[] = []
        const missingSizeSet = new Set<string>()
        sizes.forEach((size) => {
          if (!selectedSizes.has(size)) return
          const selectedId = selectedIds[size]
          if (!selectedId || !collectionById.has(selectedId)) {
            missingSizes.push(size)
            missingSizeSet.add(size)
          }
        })
        const unresolved = sizes.filter((size) => !selectedSizes.has(size) || missingSizeSet.has(size))
        if (unresolved.length) {
          const detection = detectSizeVariables(collectionVariables, unresolved, sizeMap, collection.defaultModeId)
          missingSizes.push(...detection.missing)
        }
        if (missingSizes.length) {
          previewIssues.push(`Missing variables: ${missingSizes.map((size) => `size:${size}`).join(', ')}`)
        }
      }
    }
    const message = `Preview: ${targetNames.length} styles, ${conflicts.length} conflicts${previewIssues.length ? `. ${previewIssues.join(' ')}` : ''}`
    figma.ui.postMessage({ type: 'preview', message })
    return
  }

  if (conflicts.length) {
    const conflictKey = targetNames.join('|')
    if (overwriteConfirmationKey !== conflictKey) {
      overwriteConfirmationKey = conflictKey
      postError('Conflicts found. Run Generate again to overwrite.')
      return
    }
    overwriteConfirmationKey = null
  } else {
    overwriteConfirmationKey = null
  }

  const orphanTemps = existingStyles.filter((s) => s.name.startsWith('__tmp__/'))
  orphanTemps.forEach((s) => s.remove())

  const tempStyles: Array<{ style: TextStyle; targetName: string }> = []
  const createdAllStyles: TextStyle[] = []

  try {
    const { availableWeights, failed } = await ensureFontsLoaded(msg.payload.fontFamily, weights)
    
    if (failed.length > 0) {
      figma.notify(`Skipped missing font styles: ${failed.join(', ')}`, { timeout: 3000 })
    }

    if (availableWeights.length === 0) {
      throw new Error(`No available font styles found for ${msg.payload.fontFamily}`)
    }

    const sizeVariables = new Map<string, Variable>()
    let lineHeightVariable: Variable | null = null
    let letterSpacingVariable: Variable | null = null

    if (msg.payload.bindVariables) {
      const collectionName = msg.payload.variableCollection.trim()
      const collections = await figma.variables.getLocalVariableCollectionsAsync()
      let collection =
        collections.find((c) => c.name === collectionName) ??
        collections.find((c) => c.name.toLowerCase() === collectionName.toLowerCase())

      // If collection doesn't exist and we are in "New" mode, create it.
      if (!collection && msg.payload.variableMethod === 'new') {
         collection = figma.variables.createVariableCollection(collectionName || 'Typography')
         // Rename default mode to 'Value' or keep 'Mode 1'
      }

      if (!collection) {
        throw new Error(`Variable collection not found: ${collectionName}`)
      }
      const existingVariables = await figma.variables.getLocalVariablesAsync()
      const collectionVariables = existingVariables.filter((v) => v.variableCollectionId === collection.id)
      const collectionById = new Map(collectionVariables.map((variable) => [variable.id, variable]))
      const collectionByName = new Map(collectionVariables.map((variable) => [variable.name.toLowerCase(), variable]))
      const selectedIds = msg.payload.sizeVariableSelections || {}
      const unresolved: string[] = []

      sizes.forEach((size) => {
        const selectedId = selectedIds[size]
        if (selectedId && collectionById.has(selectedId)) {
          sizeVariables.set(size, collectionById.get(selectedId) as Variable)
        } else {
          unresolved.push(size)
        }
      })

      if (unresolved.length) {
        const detection = detectSizeVariables(collectionVariables, unresolved, sizeMap, collection.defaultModeId)
        // Create missing variables if needed, or throw error if expecting existing
      if (detection.missing.length) {
        if (msg.payload.variableMethod === 'new') {
           // Create missing variables
           // Note: We need to know the values to create them.
           // Since we don't have values for missing variables (they are just names),
           // we should probably warn or try to create them with default values?
           // Actually, if we are in "New" mode, we should create variables based on the sizes we are generating.
           // But here we are looking for "detected" variables.
           // If "New" mode is selected, we should create variables for the sizes in the payload.
           
           // However, the logic here is inside `if (msg.payload.bindVariables)`.
           // And it uses `detectSizeVariables` to find variables matching the *names*.
           
           // If we are in 'new' mode, we should probably create variables for ALL sizes in `sizes` list.
           
           // Let's implement creation logic:
           for (const missingSize of detection.missing) {
             const fontSize = sizeMap.get(missingSize)
             if (fontSize) {
               const variableName = `${rootFolder}/${missingSize}`
               const existing = collectionByName.get(variableName.toLowerCase())
               if (existing) {
                 sizeVariables.set(missingSize, existing)
                 continue
               }
               const newVar = figma.variables.createVariable(
                 variableName,
                 collection,
                 'FLOAT'
               )
               newVar.setValueForMode(collection.defaultModeId, fontSize)
               sizeVariables.set(missingSize, newVar)
               collectionByName.set(variableName.toLowerCase(), newVar)
             }
           }
        } else {
          throw new Error(`Missing size variables for: ${detection.missing.join(', ')}`)
        }
      }
        detection.matches.forEach((variable, size) => {
          sizeVariables.set(size, variable)
        })
      }
      lineHeightVariable = findVariableByAliases(collectionVariables, LINE_HEIGHT_ALIASES)
      letterSpacingVariable = findVariableByAliases(collectionVariables, LETTER_SPACING_ALIASES)
    }

    const tempSuffix = `__tmp__${Date.now()}`

    for (const size of SIZE_GROUPS) {
      if (sizes.indexOf(size) === -1) continue
      const fontSize = sizeMap.get(size)
      if (!fontSize) continue
      for (const weight of availableWeights) {
        const style = figma.createTextStyle()
        style.name = `__tmp__/${rootFolder}/${size}/${weight}_${tempSuffix}`
        createdAllStyles.push(style)
        style.fontName = { family: msg.payload.fontFamily.trim(), style: WEIGHT_STYLE_MAP[weight] ?? weight }
        style.fontSize = fontSize
        if (msg.payload.lineHeight === 'Auto') {
          style.lineHeight = { unit: 'AUTO' }
        } else {
          style.lineHeight = { value: msg.payload.lineHeight as number, unit: 'PERCENT' }
        }
        
        if (msg.payload.letterSpacing === 'Auto') {
          style.letterSpacing = { value: 0, unit: 'PIXELS' }
        } else {
          style.letterSpacing = { value: msg.payload.letterSpacing as number, unit: 'PIXELS' }
        }

        if (msg.payload.bindVariables) {
          const sizeVariable = sizeVariables.get(size) ?? null
          style.setBoundVariable('fontSize', sizeVariable)
          style.setBoundVariable('lineHeight', lineHeightVariable)
          style.setBoundVariable('letterSpacing', letterSpacingVariable)
        }

        const targetName = applyTemplate(DEFAULT_NAME_TEMPLATE, {
          root: rootFolder,
          size,
          weight
        })
        tempStyles.push({ style, targetName })
      }
    }

    conflicts.forEach((name) => existingByName.get(name)?.remove())

    tempStyles.forEach(({ style, targetName }) => {
      style.name = targetName
    })

    figma.notify(`Generated ${tempStyles.length} text styles.`)
    postSuccess(`Generated ${tempStyles.length} text styles.`)
  } catch (error) {
    createdAllStyles.forEach((style) => style.remove())
    postError(`Failed to generate styles: ${error instanceof Error ? error.message : 'Unknown error'}`)
  }
}
