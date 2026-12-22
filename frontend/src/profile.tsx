/** Sahibin kimlik alanları: kayıtta ve eski hesapların aydınlatma onayında kullanılır. */
import { useState } from 'react';
import { isPastOrTodayDate, isValidFullName, normalizeFullName, todayTr } from '@dm/shared';
import { Field } from './ui';

export function useProfile() {
  const [fullName, setFullName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const errs = {
    fullName: !isValidFullName(normalizeFullName(fullName)) ? 'Ad soyadını harflerle yaz (ör. Ayşe Yılmaz).' : null,
    birthDate: !isPastOrTodayDate(birthDate, new Date()) ? 'Geçerli bir doğum tarihi gir.' : null,
  };
  return { fullName, setFullName, birthDate, setBirthDate, errs, valid: !errs.fullName && !errs.birthDate, value: { fullName: normalizeFullName(fullName), birthDate } };
}

export function ProfileFields({ p, touched }: { p: ReturnType<typeof useProfile>; touched: boolean }) {
  return (
    <>
      <Field label="Ad soyad" autoComplete="name" required maxLength={100} value={p.fullName} onChange={(e) => p.setFullName(e.target.value)} error={touched ? p.errs.fullName : null} />
      <Field
        label="Doğum tarihi"
        type="date"
        autoComplete="bday"
        required
        min="1900-01-01"
        max={todayTr(new Date())}
        value={p.birthDate}
        onChange={(e) => p.setBirthDate(e.target.value)}
        hint="Ad ve doğum tarihin yalnız bir ölüm belgesi sunulursa kimliğini karşılaştırmak için kullanılır."
        error={touched ? p.errs.birthDate : null}
      />
    </>
  );
}
