import React, { useState } from 'react';
import { Award, Users } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { PageHeader } from '../PageHeader';
import { HallOfFameView } from './HallOfFameView';
import { MentorHallOfFameView } from './MentorHallOfFameView';

type HallOfFameTab = 'trainees' | 'mentors';

export const HallOfFamePage: React.FC = () => {
  const { currentUser } = useApp();
  const [tab, setTab] = useState<HallOfFameTab>(currentUser.role === 'admin' ? 'mentors' : 'trainees');

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="APRESIASI & TRANSPARANSI POIN"
        title="Hall of Fame"
        description="Lihat peringkat peserta dan mentor. Poin, penalti, dan perhitungan ditampilkan secara transparan agar progres dapat dipantau dengan jelas."
      />

      <div className="flex flex-wrap gap-2 rounded-2xl border border-[#E4EAF0] bg-white p-1.5 shadow-sm">
        <button
          type="button"
          onClick={() => setTab('trainees')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition ${
            tab === 'trainees' ? 'bg-[#123B59] text-white' : 'text-[#6F7F8D] hover:bg-[#F4F6F8]'
          }`}
        >
          <Users className="h-4 w-4" />
          Peringkat Peserta
        </button>
        <button
          type="button"
          onClick={() => setTab('mentors')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition ${
            tab === 'mentors' ? 'bg-[#123B59] text-white' : 'text-[#6F7F8D] hover:bg-[#F4F6F8]'
          }`}
        >
          <Award className="h-4 w-4" />
          Peringkat Mentor
        </button>
      </div>

      {tab === 'trainees' ? <HallOfFameView embedded /> : <MentorHallOfFameView embedded />}
    </div>
  );
};
