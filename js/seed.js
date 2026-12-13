// The brain parts you start with. After the first visit these live in your own
// data and you can rename, recolour, move or delete them from the site.
//
// meshPattern links a part to pieces of the 3D model (names from the Allen
// Human Brain Atlas, e.g. "superior_frontal_gyrus") so the right area lights up.

export const DEFAULT_PARTS = [
  {
    id: 'frontal', anchorPattern: '^(middle_frontal_gyrus|superior_frontal_gyrus)$', name: 'Frontal lobe', color: '#5aa9ff',
    meshPattern: '^(precentral_gyrus|superior_frontal_gyrus|middle_frontal_gyrus|inferior_frontal_gyrus_.*|gyrus_rectus.*|.*orbital_gyrus|paracentral_lobule_rostral_part|frontal_operculum|paracingulate_gyrus|rostral_gyrus|frontomarginal_gyrus|frontal_pole)$',
    function: 'Planning, decision-making, working memory, voluntary movement, speech production, personality and impulse control.',
    location: 'Front of each hemisphere, in front of the central sulcus and above the lateral (Sylvian) fissure.',
    subs: ['Prefrontal cortex', 'Primary motor cortex', 'Premotor and supplementary motor areas', "Broca's area", 'Orbitofrontal cortex'],
  },
  {
    id: 'parietal', anchorPattern: '^(supramarginal_gyrus|angular_gyrus|supraparietal_lobule)$', name: 'Parietal lobe', color: '#ffd166',
    meshPattern: '^(postcentral_gyrus|supraparietal_lobule|supramarginal_gyrus|angular_gyrus|precuneus|paracentral_lobule_caudal_part|parietal_operculum)$',
    function: 'Body sensation (touch, temperature, pain, body position), spatial awareness, attention, and combining information from different senses.',
    location: 'Top and upper back of each hemisphere, behind the central sulcus and above the occipital lobe.',
    subs: ['Primary somatosensory cortex', 'Superior parietal lobule', 'Supramarginal gyrus', 'Angular gyrus', 'Precuneus'],
  },
  {
    id: 'temporal', anchorPattern: '^(middle_temporal_gyrus)$', name: 'Temporal lobe', color: '#3fd3a6',
    meshPattern: '^(superior_temporal_gyrus|middle_temporal_gyrus|inferior_temporal_gyrus|occipitotemporal_fusiform_gyrus_temporal_part|transverse_temporal_gyrus.*|planum_temporale|temporal_pole|planum_polare)$',
    function: 'Hearing, understanding language, recognising faces and objects, and helping to form memories.',
    location: 'Lower side of each hemisphere, below the lateral fissure, roughly behind the temples.',
    subs: ['Primary auditory cortex', "Wernicke's area", 'Fusiform gyrus', 'Medial temporal lobe'],
  },
  {
    id: 'occipital', anchorPattern: '^(inferior_occipital_gyrus|superior_occipital_gyrus|occipital_pole)$', name: 'Occipital lobe', color: '#b98cff',
    meshPattern: '^(occipital_pole|cuneus|lingual_gyrus.*|lateral_occipitotemporal_fusiform_gyrus_occipital_part|inferior_occipital_gyrus|superior_occipital_gyrus)$',
    function: 'Vision: processing shape, colour, motion and depth.',
    location: 'Back of the brain, behind the parietal and temporal lobes.',
    subs: ['Primary visual cortex (V1)', 'Visual association areas', 'Cuneus', 'Lingual gyrus'],
  },
  {
    id: 'cerebellum', anchorPattern: '^(lateral_hemisphere_of_cerebellum)$', name: 'Cerebellum', color: '#62d9ef',
    meshPattern: '^(cerebellar_vermis|paravermis_of_cerebellum|lateral_hemisphere_of_cerebellum|cerebellar_deep_nuclei)$',
    function: 'Coordination, balance, posture, timing of movements and motor learning; also contributes to some thinking and language.',
    location: 'Below the occipital lobes at the back of the skull, behind the brainstem.',
    subs: ['Vermis', 'Cerebellar hemispheres', 'Deep cerebellar nuclei', 'Cerebellar peduncles'],
  },
  {
    id: 'brainstem', anchorPattern: '^(basilar_part_of_pons)$', name: 'Brainstem', color: '#ff9f5a',
    meshPattern: '^(basilar_part_of_pons|pontine_tegmentum|pyramidal_part_of_medulla_oblongata|tegmentum_of_medulla_oblongata|inferior_olive|substantia_nigra|superior_colliculus|cerebral_peduncle.*|pretectal_region|.*cerebellar_peduncle.*)$',
    function: 'Connects the brain to the spinal cord; controls breathing, heart rate, sleep and wakefulness; holds most cranial nerve nuclei.',
    location: 'Base of the brain, continuous with the spinal cord, in front of the cerebellum.',
    subs: ['Midbrain', 'Pons', 'Medulla oblongata', 'Cranial nerve nuclei'],
  },
  {
    id: 'hippocampus', name: 'Hippocampus', color: '#c6f25e', deep: true,
    meshPattern: '^(head|body|tail)_of_hippocampus$',
    function: 'Forming new memories of facts and events, and spatial navigation.',
    location: 'Deep inside the medial temporal lobe, curving along the floor of each lateral ventricle.',
    subs: ['Dentate gyrus', 'CA fields (CA1 to CA4)', 'Subiculum', 'Memory consolidation'],
  },
  {
    id: 'amygdala', name: 'Amygdala', color: '#ff6f7d', deep: true,
    meshPattern: '^(amygdaloid_complex|anterior_amygdaloid_area|central_nuclear_group|lateral_nucleus|basolateral_nucleus.*|basomedial_nucleus.*|anterior_cortical_nucleus|posterior_cortical_nucleus|medial_nucleus|amygdalohippocampal_area)$',
    function: 'Emotion, especially detecting threat and fear; emotional memory and learning.',
    location: 'Deep in the front of the medial temporal lobe, just in front of the hippocampus.',
    subs: ['Basolateral complex', 'Central nucleus', 'Fear conditioning'],
  },
  {
    id: 'thalamus', name: 'Thalamus', color: '#f2a3ff', deep: true,
    meshPattern: '^(thalamus|.*nucleus_of_thalamus|.*nuclear_complex_of_thalamus|reuniens.*|pulvinar_of_thalamus|ventral_posterior_.*|.*geniculate_nucle.*|midline_nuclear_complex)$',
    function: 'Relay and gateway for almost all sensory information (except smell) on its way to the cortex; also involved in attention, alertness and movement loops.',
    location: 'Centre of the brain, above the brainstem, on both sides of the third ventricle.',
    subs: ['Sensory relay nuclei', 'Lateral geniculate nucleus', 'Medial geniculate nucleus', 'Pulvinar'],
  },
  {
    id: 'spinal-cord', name: 'Spinal cord', color: '#5ad1e6', deep: true,
    meshPattern: 'spinal_cord', anchorPattern: '^(sixth|seventh)_thoracic_spinal_cord_segment$',
    viewRadius: 3.3,
    function: 'Carries sensory signals up to the brain and motor commands down to the body; runs reflexes on its own; holds the circuits for walking rhythm and many automatic functions.',
    location: 'Inside the vertebral canal of the spine, from the medulla oblongata at the base of the skull down to about the first or second lumbar vertebra.',
    subs: ['Cervical segments (C1 to C8)', 'Thoracic segments (T1 to T12)', 'Lumbar segments (L1 to L5)', 'Sacral segments (S1 to S5)', 'Grey matter and horns', 'White matter tracts', 'Spinal nerves and reflexes'],
  },
  {
    id: 'vertebral-column', name: 'Vertebral column', color: '#e8c872',
    meshPattern: '^[CTL]\\d+_vertebra', anchorPattern: '^L3_vertebra$',
    anchorFromSide: true, viewRadius: 3.9,
    function: 'Protects the spinal cord, holds the body upright and carries its weight, lets the trunk bend and twist, and anchors muscles and ribs.',
    location: 'Down the back of the body, from the base of the skull to the pelvis: 7 cervical, 12 thoracic and 5 lumbar vertebrae, then the sacrum and coccyx.',
    subs: ['Cervical vertebrae (C1 to C7)', 'Thoracic vertebrae (T1 to T12)', 'Lumbar vertebrae (L1 to L5)', 'Sacrum and coccyx', 'Intervertebral discs', 'Joints and ligaments'],
  },
];

/** Parts added after the first version. Each one is added once to existing atlases. */
export const ADDED_PARTS = ['spinal-cord', 'vertebral-column'];
