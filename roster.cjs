function validateRoster(manifest) {
  const ids = new Set();
  if (!Array.isArray(manifest?.games) || !manifest.games.length) throw Error('Empty roster');
  for (const game of manifest.games) {
    if (!/^[a-z0-9][a-z0-9_-]{0,95}$/.test(game?.id || '') || ids.has(game.id)
        || ['constructor','prototype','con','prn','aux','nul'].includes(game.id)
        || typeof game.title !== 'string' || !game.title.trim()
        || !/^[\w-]+\/[\w.-]+$/.test(game.repo || '')
        || (game.artSubpath != null && (typeof game.artSubpath !== 'string' || game.artSubpath.split('/').includes('..')))
        || (game.releaseTag && (!game.assetName || game.delivery === 'branch-zip'))) {
      throw Error('Invalid or duplicate game entry: ' + game?.id);
    }
    ids.add(game.id);
  }
  return manifest;
}

function releaseAsset(game, release) {
  const assets = (release?.assets || []).filter(a => /\.zip$/i.test(a.name));
  if (game.assetName) {
    const file = assets.find(a => a.name === game.assetName);
    if (!file) throw Error('Release is missing ' + game.assetName);
    return file;
  }
  return assets.find(a => a.name.toLowerCase().includes((game.assetKeyword || '.zip').toLowerCase())) || assets[0];
}

module.exports = { validateRoster, releaseAsset };
