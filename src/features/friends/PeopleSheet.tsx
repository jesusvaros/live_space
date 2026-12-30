import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal } from '../../components/ui/AppPrimitives';
import Avatar from '../../components/ui/Avatar';
import { useAuth } from '../../contexts/AuthContext';
import type { Person, Relation } from '../../services/friends.service';
import FollowPersonButton from './FollowPersonButton';

export type SheetPerson = Person & Partial<Relation>;

// A list of people in a bottom sheet («Amigos que van», «Amigos que la
// siguen»): each opens their profile and carries its follow button. Everyone
// listed is someone you follow unless `iFollow` says otherwise.
const PeopleSheet: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  title: string;
  people: SheetPerson[];
}> = ({ isOpen, onClose, title, people }) => {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const mySubjectId = profile?.subject_id ?? null;
  // Unfollowing here keeps the person in the list (with «Seguir») until it closes.
  const [changed, setChanged] = useState<Record<string, Relation>>({});
  useEffect(() => {
    if (!isOpen) setChanged({});
  }, [isOpen]);

  return (
    <Modal isOpen={isOpen} onDidDismiss={onClose} initialBreakpoint={0.6} title={title}>
      <div className="max-h-[80dvh] overflow-y-auto px-4 pb-[calc(20px+env(safe-area-inset-bottom,0px))] pt-3">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" aria-hidden />
        <h3 className="font-display text-lg font-bold text-app-ink">
          {title} <span className="font-mono text-[13px] font-semibold text-white/50">{people.length}</span>
        </h3>
        <ul className="mt-2 flex flex-col">
          {people.map(person => {
            const relation: Relation = changed[person.id] ?? { iFollow: person.iFollow ?? true, followsMe: person.followsMe ?? false };
            return (
              <li key={person.id} className="flex items-center gap-3 border-b border-white/[0.06] py-2 last:border-b-0">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    navigate(`/profile/${person.id}`);
                  }}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <Avatar name={person.name} src={person.avatarUrl} className="h-11 w-11 text-[15px]" />
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-semibold text-app-ink">{person.name}</span>
                    {person.username ? <span className="block truncate text-[13px] text-white/50">@{person.username}</span> : null}
                  </span>
                </button>
                {mySubjectId && person.subjectId && person.subjectId !== mySubjectId ? (
                  <FollowPersonButton
                    mySubjectId={mySubjectId}
                    theirSubjectId={person.subjectId}
                    relation={relation}
                    onChange={next => setChanged(previous => ({ ...previous, [person.id]: next }))}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </Modal>
  );
};

export default PeopleSheet;
