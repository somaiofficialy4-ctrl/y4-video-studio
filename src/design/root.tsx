import { ThumbnailArt, type ThumbnailArtProps } from '../thumbnail/art.tsx';
import { thumbnailCatalog, thumbnailSize } from '../thumbnail/catalog.ts';
import { Composition, registerRoot } from 'remotion';
import { DesignComposition, type DesignCompositionProps } from './composition.tsx';
import { defaultDesign, dimensions, fps, totalFrames } from './contracts.ts';

const sample: DesignCompositionProps = {
  manifest: { title: 'Y4 Video Studio', scenes: [], narrationFrames: 0 },
  settings: defaultDesign, template: 'explainer', format: 'landscape',
};

const still: ThumbnailArtProps = { spec: { template: thumbnailCatalog[0].id, format: 'landscape', platform: 'youtube',
  headline: 'Y4', typography: { design: 'automatic' }, background: '#FFFFFF', image: null, x: 50, y: 50, zoom: 100,
  framing: 'cover', logo: 'left' } };

function Root() {
  return <>
    <Composition id="Y4-Thumbnail" component={ThumbnailArt} {...thumbnailSize.landscape} fps={fps} durationInFrames={1}
      defaultProps={still} calculateMetadata={({ props }) => thumbnailSize[props.spec.format]} />
    <Composition id="Y4-Landscape" component={DesignComposition} {...dimensions.landscape} fps={fps}
      durationInFrames={totalFrames} calculateMetadata={({ props }) => ({ durationInFrames: props.preview?.frames ?? totalFrames })} defaultProps={sample} />
    <Composition id="Y4-Portrait" component={DesignComposition} {...dimensions.portrait} fps={fps}
      durationInFrames={totalFrames} calculateMetadata={({ props }) => ({ durationInFrames: props.preview?.frames ?? totalFrames })} defaultProps={{ ...sample, format: 'portrait' }} />
  </>;
}

registerRoot(Root);
