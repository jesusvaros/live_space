import React from 'react';
import { useInView } from '../../shared/hooks/useInView';

type LazyImageProps = Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'loading'> & {
  // How far below the screen it starts loading.
  rootMargin?: string;
};

/**
 * An image that asks for its file only once it is (about to be) on screen.
 * `loading="lazy"` alone still downloads every tile of a sideways row and
 * everything within a couple of screens: on a gallery that is most of it.
 * Give it its size with classes: it holds its place while empty.
 */
const LazyImage: React.FC<LazyImageProps> = ({ src, alt = '', rootMargin, ...rest }) => {
  const [ref, seen] = useInView<HTMLImageElement>(rootMargin);
  return <img ref={ref} src={seen ? src : undefined} alt={seen ? alt : ''} decoding="async" {...rest} />;
};

export default LazyImage;
