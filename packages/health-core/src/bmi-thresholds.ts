// BMI cut-offs in kg/m², each a lower bound of its class.
export const BMI_THRESHOLDS = {
  normal: 18.5,
  overweight: 25,
  obese: 30, // class I
  obeseClass2: 35,
  obeseClass3: 40,
} as const;

// Above this BMI, the plan opens the weight-medicine card for an elevated
// BMI category even with no other marker raised.
export const BMI_WEIGHT_MEDICINE_ALONE = 28;
