import React, { useCallback, useRef } from 'react';
import { useInRouterContext } from 'react-router-dom';
import { Content, Page } from './ui/AppPrimitives';
import AppHeader, { AppHeaderProps } from './AppHeader';
import UploadProgressPill from './UploadProgressPill';
import { SCROLL_ROOT_ATTRIBUTE, useScrollMemory } from '../app/scrollMemory';

// Renders nothing: keeps the page's scroll across «Volver» and the tabs.
const ScrollMemory: React.FC<{ scrollerRef: React.RefObject<HTMLElement | null> }> = ({ scrollerRef }) => {
  useScrollMemory(scrollerRef);
  return null;
};

type AppShellProps = {
  children: React.ReactNode;
  headerProps?: AppHeaderProps | null;
  headerPlacement?: 'inside' | 'outside';
  contentClassName?: string;
  contentFullscreen?: boolean;
  contentWrapperClassName?: string | false;
  contentRef?: React.Ref<HTMLElement>;
  /** The page shows the upload progress itself (a concert's upload button). */
  hideUploadPill?: boolean;
};

const AppShell: React.FC<AppShellProps> = ({
  children,
  headerProps = {},
  headerPlacement = 'inside',
  contentClassName,
  contentFullscreen = true,
  contentWrapperClassName = 'min-h-full',
  contentRef,
  hideUploadPill = false,
}) => {
  const headerNode = headerProps ? <AppHeader {...headerProps} /> : null;
  const inRouter = useInRouterContext();
  // The page's own ref and the one the scroll memory reads.
  const scrollerRef = useRef<HTMLElement | null>(null);
  const setScroller = useCallback(
    (node: HTMLElement | null) => {
      scrollerRef.current = node;
      if (typeof contentRef === 'function') contentRef(node);
      else if (contentRef) (contentRef as React.MutableRefObject<HTMLElement | null>).current = node;
    },
    [contentRef],
  );
  const content = (
    <>
      {headerPlacement === 'inside' ? headerNode : null}
      {children}
    </>
  );

  return (
    <Page>
      {headerPlacement === 'outside' ? headerNode : null}
      <Content
        ref={setScroller}
        fullscreen={contentFullscreen}
        className={contentClassName}
        {...{ [SCROLL_ROOT_ATTRIBUTE]: '' }}
      >
        {contentWrapperClassName === false ? content : <div className={contentWrapperClassName}>{content}</div>}
      </Content>
      {inRouter ? <ScrollMemory scrollerRef={scrollerRef} /> : null}
      {/* Background uploads (src/media/uploadQueue.ts); renders nothing when idle.
          Kept between the round back / share buttons pages put in the top
          corners (44 px at 16 px from the edge). */}
      <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top,0px)+8px)] z-[1400] flex justify-center px-[68px]">
        {/* Still mounted when hidden: mounting it resumes saved uploads. */}
        <UploadProgressPill className={`pointer-events-auto w-full max-w-sm ${hideUploadPill ? 'hidden' : ''}`} />
      </div>
    </Page>
  );
};

export default AppShell;
