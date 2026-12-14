import { useEffect, useRef } from 'react';
import { underPetPillShift } from './underPetPillStack';
import { Globe } from 'lucide-react';
import { useWebLearningOffer, webLearningOfferStore } from '../../web-learning/webLearningOffer';

/**
 * Under the model while she asks to go online to learn: where, and 去吧 / 不用了. Saying yes or
 * no in chat answers it too. Follows the pet shell every frame like the screen-watch pill.
 */
export function WebLearningAskPill(props: { centerShift: number; offsetBelowCenter: number; ownerId: string }) {
  const offer = useWebLearningOffer();
  const ref = useRef<HTMLDivElement>(null);
  const { centerShift, offsetBelowCenter, ownerId } = props;
  useEffect(() => {
    if (!offer) return undefined;
    let frame = 0;
    const follow = () => {
      const pill = ref.current;
      const shell = document.querySelector<HTMLElement>(`[data-desktop-pet-owner-id="${ownerId}"]`);
      const parent = pill?.offsetParent?.getBoundingClientRect();
      if (pill && shell && parent) {
        const box = shell.getBoundingClientRect();
        pill.style.left = `${box.left - parent.left + box.width / 2 + centerShift}px`;
        pill.style.top = `${box.top - parent.top + box.height / 2 + offsetBelowCenter + underPetPillShift(pill)}px`;
        pill.style.visibility = 'visible';
      }
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [centerShift, offer, offsetBelowCenter, ownerId]);
  if (!offer) return null;
  return (
    <div
      ref={ref}
      data-desktop-pet-interactive="true"
      data-desktop-pet-window-shape="true"
      data-desktop-pet-native-scope="pet"
      data-under-pet-pill={ownerId}
      data-web-learning-ask-pill="asking"
      className="absolute z-[72] flex items-center gap-1.5 whitespace-nowrap rounded-full border border-primary/45 bg-white/90 py-1 pl-2.5 pr-1 text-[11px] font-semibold text-foreground shadow-[0_8px_20px_rgba(214,84,140,0.22)] backdrop-blur-md"
      style={{ left: 0, top: 0, transform: 'translateX(-50%)', visibility: 'hidden' }}
      title={offer.plan.topic}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <Globe className="h-3.5 w-3.5 text-primary" />
      <span>{offer.petName}{offer.plan.invite?.length ? `和${offer.plan.invite.map((item) => item.name).join('、')}` : ''}想去{offer.plan.site}学习</span>
      <button type="button" onClick={() => webLearningOfferStore.answer(true)} className="rounded-full bg-primary px-2 py-0.5 text-white hover:bg-primary/85">去吧</button>
      <button type="button" onClick={() => webLearningOfferStore.answer(false)} className="rounded-full px-2 py-0.5 text-muted-foreground hover:bg-black/5">不用了</button>
    </div>
  );
}
