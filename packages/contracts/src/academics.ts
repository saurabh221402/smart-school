import { z } from 'zod';
import { zId } from './common';

/** Standard class ladder for Indian K-12 (FR-ACA-01). `order` sorts classes. */
export const STANDARD_CLASSES = [
  { name: 'Nursery', nameHi: 'नर्सरी', order: 0 },
  { name: 'LKG', nameHi: 'एलकेजी', order: 1 },
  { name: 'UKG', nameHi: 'यूकेजी', order: 2 },
  ...Array.from({ length: 12 }, (_, i) => ({ name: String(i + 1), nameHi: String(i + 1), order: i + 3 })),
] as const;

export const zStream = z.enum(['none', 'science', 'commerce', 'humanities']);

export const zClassCreate = z.object({
  name: z.string().trim().min(1).max(30),
  nameHi: z.string().trim().max(30).optional(),
  order: z.number().int().min(0).max(100),
  stream: zStream.default('none'),
  sections: z.array(z.string().trim().min(1).max(10)).max(20).default(['A']),
});

export const zClassBulk = z.object({
  /** e.g. ['Nursery','LKG','UKG','1',...,'12'] */
  classes: z.array(z.string()).min(1).max(20),
  sections: z.array(z.string().trim().min(1).max(10)).min(1).max(20),
  capacity: z.number().int().min(1).max(200).default(40),
  /** Streams to create for classes 11 and 12 */
  seniorStreams: z.array(zStream.exclude(['none'])).default([]),
});

export const zSectionCreate = z.object({
  classId: zId,
  name: z.string().trim().min(1).max(10),
  capacity: z.number().int().min(1).max(200).default(40),
  room: z.string().trim().max(30).optional(),
});
export const zSectionUpdate = zSectionCreate.omit({ classId: true }).partial();

export const zSubjectCreate = z.object({
  code: z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9-]+$/),
  name: z.string().trim().min(1).max(80),
  nameHi: z.string().trim().max(80).optional(),
  type: z.enum(['scholastic', 'co_scholastic', 'optional']).default('scholastic'),
});
export const zSubjectUpdate = zSubjectCreate.partial();

export const zClassSubjects = z.object({
  subjects: z.array(z.object({ subjectId: zId, isOptional: z.boolean().default(false) })).max(40),
});

export const zAssignment = z.object({
  sectionId: zId,
  membershipId: zId,
  subjectId: zId.nullable().default(null),
  isClassTeacher: z.boolean().default(false),
});

/** Default CBSE subject master offered on first setup. */
export const DEFAULT_SUBJECTS = [
  { code: 'ENG', name: 'English', nameHi: 'अंग्रेज़ी', type: 'scholastic' },
  { code: 'HIN', name: 'Hindi', nameHi: 'हिन्दी', type: 'scholastic' },
  { code: 'MATH', name: 'Mathematics', nameHi: 'गणित', type: 'scholastic' },
  { code: 'EVS', name: 'Environmental Studies', nameHi: 'पर्यावरण अध्ययन', type: 'scholastic' },
  { code: 'SCI', name: 'Science', nameHi: 'विज्ञान', type: 'scholastic' },
  { code: 'SST', name: 'Social Science', nameHi: 'सामाजिक विज्ञान', type: 'scholastic' },
  { code: 'SKT', name: 'Sanskrit', nameHi: 'संस्कृत', type: 'optional' },
  { code: 'COMP', name: 'Computer Science', nameHi: 'कंप्यूटर विज्ञान', type: 'scholastic' },
  { code: 'PHY', name: 'Physics', nameHi: 'भौतिकी', type: 'scholastic' },
  { code: 'CHEM', name: 'Chemistry', nameHi: 'रसायन विज्ञान', type: 'scholastic' },
  { code: 'BIO', name: 'Biology', nameHi: 'जीव विज्ञान', type: 'scholastic' },
  { code: 'ACC', name: 'Accountancy', nameHi: 'लेखाशास्त्र', type: 'scholastic' },
  { code: 'BST', name: 'Business Studies', nameHi: 'व्यवसाय अध्ययन', type: 'scholastic' },
  { code: 'ECO', name: 'Economics', nameHi: 'अर्थशास्त्र', type: 'scholastic' },
  { code: 'ART', name: 'Art Education', nameHi: 'कला शिक्षा', type: 'co_scholastic' },
  { code: 'PE', name: 'Health and Physical Education', nameHi: 'स्वास्थ्य एवं शारीरिक शिक्षा', type: 'co_scholastic' },
] as const;
