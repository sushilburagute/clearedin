import {
  createDefaultCategoryModes,
  type CategoryModes,
} from '@clearedin/contracts';

const common = {
  ...createDefaultCategoryModes(),
  sponsored: 'hide',
  engagement_bait: 'hide',
} satisfies CategoryModes;

export const PRESETS = [
  {
    name: 'Job hunt',
    modes: {
      ...common,
      job_posting: 'always_show',
      referral: 'always_show',
      career_advice: 'always_show',
      promotion: 'hide',
      motivational_story: 'hide',
    },
  },
  {
    name: 'Technical learning',
    modes: {
      ...common,
      technical_content: 'always_show',
      industry_news: 'always_show',
      job_posting: 'hide',
      referral: 'hide',
      motivational_story: 'hide',
      promotion: 'hide',
    },
  },
  {
    name: 'Networking',
    modes: {
      ...common,
      event: 'always_show',
      personal_update: 'always_show',
      referral: 'always_show',
      promotion: 'hide',
    },
  },
  {
    name: 'Quiet feed',
    modes: {
      ...common,
      motivational_story: 'hide',
      promotion: 'hide',
      product_launch: 'hide',
      event: 'hide',
      career_advice: 'hide',
    },
  },
] as const satisfies readonly { name: string; modes: CategoryModes }[];
